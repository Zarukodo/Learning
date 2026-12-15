import hashlib
import inspect
import io
import json
import logging
import math
import pickle
from collections import Counter
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel
from scipy.linalg import orthogonal_procrustes
from sklearn.cluster import HDBSCAN, KMeans
from sklearn.decomposition import PCA
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.i18n import is_english, resolve_user_lang
from app.core.model_router import ModelConfigError, get_effective_model_prefs, model_router
from app.core.storage import storage_backend
from app.models.nebula import GraphEdge, InsightCard, NebulaCluster
from app.models.paper import Paper, PaperArtifact, PaperBlock, PaperSkeleton
from app.models.user import UserProfile
from app.prompts.phase3_prompts import (
    build_cluster_naming_prompt,
    get_cluster_naming_system_prompt,
)
from app.services.isomorphism.embedding_service import to_float_list

logger = logging.getLogger(__name__)

ViewMode = Literal["domain", "structure", "hybrid"]
WORLD_SPAN = 420.0
MIN_NODE_SEPARATION = 24.0


class ClusterLabelItem(BaseModel):
    cluster_index: int
    label: str


class ClusterNamingBatchSchema(BaseModel):
    clusters: list[ClusterLabelItem]


def _l2_normalize(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-12:
        return vec
    return vec / norm


def _fallback_text_vector(text: str, dim: int = 64) -> np.ndarray:
    vec = np.zeros(dim, dtype=np.float32)
    clean = (text or "").strip().lower()
    if not clean:
        vec[0] = 1.0
        return vec
    tokens = clean.split()
    for i, tok in enumerate(tokens[:160]):
        digest = hashlib.blake2b(tok.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[idx] += sign * (1.0 / (1.0 + 0.02 * i))
    for i, ch in enumerate(clean[:240]):
        vec[(ord(ch) + i) % dim] += 0.15
    return _l2_normalize(vec)


def _majority_dim(vecs: list[list[float] | None], default_dim: int = 64) -> int:
    counts = Counter(len(v) for v in vecs if v)
    if not counts:
        return default_dim
    return counts.most_common(1)[0][0]


def _prepare_view_matrix(
    papers: list[Paper],
    skeletons_by_id: dict[str, PaperSkeleton],
    *,
    view_mode: ViewMode,
    weight: float,
) -> np.ndarray:
    dom_raw = [to_float_list(p.domain_embedding) for p in papers]
    str_raw = [to_float_list(p.structure_embedding) for p in papers]
    dom_dim = _majority_dim(dom_raw, 64)
    str_dim = _majority_dim(str_raw, dom_dim)

    rows: list[np.ndarray] = []
    for p, d_list, s_list in zip(papers, dom_raw, str_raw):
        if d_list and len(d_list) == dom_dim:
            d_vec = _l2_normalize(np.asarray(d_list, dtype=np.float32))
        else:
            d_vec = _fallback_text_vector(
                f"{p.primary_discipline} {p.title} {p.abstract[:600]}", dim=dom_dim
            )

        if s_list and len(s_list) == str_dim:
            s_vec = _l2_normalize(np.asarray(s_list, dtype=np.float32))
        else:
            skel = skeletons_by_id.get(p.id)
            s_text = (
                f"{skel.core_tension} {skel.mechanism_pattern} {skel.abstract_analogy}"
                if skel and skel.core_tension
                else f"{p.title} {p.abstract[:500]}"
            )
            s_vec = _fallback_text_vector(s_text, dim=str_dim)

        if view_mode == "domain":
            rows.append(d_vec)
        elif view_mode == "structure":
            rows.append(s_vec)
        else:
            w = max(0.0, min(1.0, float(weight)))
            if dom_dim == str_dim:
                blended = _l2_normalize(w * s_vec + (1.0 - w) * d_vec)
                if float(np.linalg.norm(blended)) <= 1e-12:
                    blended = d_vec
                rows.append(blended)
            else:
                rows.append(_l2_normalize(np.concatenate([w * s_vec, (1.0 - w) * d_vec])))

    return np.vstack(rows)


def _repel_overlapping_points(coords: np.ndarray, min_sep: float = 55.0, steps: int = 35) -> np.ndarray:
    pts = coords.astype(np.float64).copy()
    n = len(pts)
    if n <= 1:
        return pts
    for _ in range(steps):
        moved = False
        for i in range(n):
            for j in range(i + 1, n):
                diff = pts[j] - pts[i]
                dist = float(np.linalg.norm(diff))
                if dist < 1e-6:
                    angle = (i * 1.618 + j * 0.75) * math.pi
                    diff = np.array([math.cos(angle), math.sin(angle)], dtype=np.float64)
                    dist = 1.0
                if dist < min_sep:
                    push = (min_sep - dist) * 0.45 * (diff / dist)
                    pts[i] -= push
                    pts[j] += push
                    moved = True
        if not moved:
            break
    pts -= pts.mean(axis=0, keepdims=True)
    return pts


def _normalize_canvas_coords(raw: np.ndarray, span: float = WORLD_SPAN) -> tuple[np.ndarray, np.ndarray, float]:
    pts = raw.astype(np.float64).copy()
    if len(pts) == 0:
        return pts, np.zeros(2, dtype=np.float64), 1.0
    mean = pts.mean(axis=0)
    centered = pts - mean
    max_abs = float(np.max(np.abs(centered)))
    scale = (span * 0.82 / max_abs) if max_abs > 1e-6 else 1.0
    return centered * scale, mean, scale


def _procrustes_align(
    new_pts: np.ndarray,
    new_ids: list[str],
    prev_coords_by_id: dict[str, tuple[float, float]],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (aligned_pts, rot_2x2, shift_2) preserving prior map orientation when refitting."""
    common_idx = [i for i, pid in enumerate(new_ids) if pid in prev_coords_by_id]
    if len(common_idx) < 3:
        return new_pts, np.eye(2, dtype=np.float64), np.zeros(2, dtype=np.float64)

    src = new_pts[common_idx]
    dst = np.array([prev_coords_by_id[new_ids[i]] for i in common_idx], dtype=np.float64)
    src_mean = src.mean(axis=0)
    dst_mean = dst.mean(axis=0)
    src_c = src - src_mean
    dst_c = dst - dst_mean

    if float(np.linalg.norm(src_c)) <= 1e-6 or float(np.linalg.norm(dst_c)) <= 1e-6:
        return new_pts, np.eye(2, dtype=np.float64), np.zeros(2, dtype=np.float64)

    rot, _ = orthogonal_procrustes(src_c, dst_c)
    aligned = (new_pts - src_mean) @ rot + dst_mean
    # Keep affine params in original space: pts @ rot + shift
    shift = dst_mean - (src_mean @ rot)
    return aligned, rot, shift


def _fit_umap_or_pca(X: np.ndarray) -> tuple[Any, np.ndarray, str]:
    n, dim = X.shape
    if n == 1:
        return None, np.zeros((1, 2), dtype=np.float64), "single"

    if n < 15:
        n_comp = min(2, n, dim)
        pca = PCA(n_components=n_comp, random_state=42)
        raw = pca.fit_transform(X)
        if raw.shape[1] == 1:
            pad = np.linspace(-0.3, 0.3, n, dtype=np.float64)[:, None]
            raw = np.hstack([raw, pad])
        return pca, raw, "pca"

    import umap

    n_neighbors = min(15, max(2, n - 1))
    # Add tiny deterministic jitter if identical vectors exist so spectral/kNN never degenerates
    rng = np.random.RandomState(42)
    X_fit = X.astype(np.float64) + rng.normal(0.0, 1e-6, size=X.shape)
    umap_kwargs: dict[str, Any] = {
        "n_components": 2,
        "n_neighbors": n_neighbors,
        "min_dist": 0.28,
        "random_state": 42,
        "n_jobs": 1,
    }
    if "compatibility_layout" in inspect.signature(umap.UMAP.__init__).parameters:
        umap_kwargs["compatibility_layout"] = True

    for init_mode, metric_mode in (
        ("spectral", "cosine"),
        ("random", "cosine"),
        ("random", "euclidean"),
    ):
        try:
            reducer = umap.UMAP(
                metric=metric_mode,
                init=init_mode,
                **umap_kwargs,
            )
            raw = reducer.fit_transform(X_fit)
            if not np.isnan(raw).any():
                return reducer, raw, "umap"
        except Exception as exc:
            logger.info("UMAP attempt (%s/%s) fallback: %s", init_mode, metric_mode, exc)

    pca = PCA(n_components=min(2, dim), random_state=42)
    raw = pca.fit_transform(X_fit)
    if raw.shape[1] == 1:
        raw = np.hstack([raw, np.zeros((n, 1), dtype=np.float64)])
    return pca, raw, "pca"


def _transform_with_reducer(saved: dict[str, Any], X_sub: np.ndarray) -> np.ndarray:
    kind = saved["mode_kind"]
    reducer = saved["reducer"]
    if kind == "single" or reducer is None:
        return np.zeros((len(X_sub), 2), dtype=np.float64)
    raw = reducer.transform(X_sub.astype(np.float64))
    if raw.shape[1] == 1:
        raw = np.hstack([raw, np.zeros((len(raw), 1), dtype=np.float64)])
    centered = (raw - saved["mean"]) * saved["scale"]
    return centered @ saved["rot"] + saved["shift"]


def _nudge_new_point(pt: np.ndarray, occupied: list[np.ndarray], idx_seed: int) -> np.ndarray:
    candidate = pt.copy()
    for attempt in range(8):
        too_close = any(float(np.linalg.norm(candidate - occ)) < MIN_NODE_SEPARATION for occ in occupied)
        if not too_close:
            return candidate
        angle = (idx_seed * 1.618 + attempt * 0.85) * math.pi
        radius = MIN_NODE_SEPARATION * (1.0 + 0.45 * attempt)
        candidate = pt + np.array([math.cos(angle) * radius, math.sin(angle) * radius], dtype=np.float64)
    return candidate


def _reducer_storage_key(view_mode: ViewMode) -> str:
    return f"nebula/reducer_{view_mode}.pkl"


def _load_saved_reducer(user_id: str, view_mode: ViewMode) -> dict[str, Any] | None:
    try:
        raw_bytes = storage_backend.read_bytes(f"{user_id}/{_reducer_storage_key(view_mode)}")
        return pickle.loads(raw_bytes)
    except FileNotFoundError:
        return None
    except Exception as exc:
        logger.warning("Failed to load reducer %s for user %s: %s", view_mode, user_id, exc)
        return None


def _save_reducer(user_id: str, view_mode: ViewMode, state: dict[str, Any]) -> None:
    buf = io.BytesIO()
    pickle.dump(state, buf)
    storage_backend.save_bytes(user_id, _reducer_storage_key(view_mode), buf.getvalue())


def _cluster_2d_points(coords: np.ndarray) -> np.ndarray:
    n = len(coords)
    if n == 0:
        return np.zeros((0,), dtype=int)
    if n < 3:
        return np.zeros((n,), dtype=int)

    labels: np.ndarray | None = None
    if n >= 15:
        try:
            min_cs = max(3, min(8, n // 5))
            hdb = HDBSCAN(min_cluster_size=min_cs, min_samples=2)
            raw_labels = hdb.fit_predict(coords)
            unique_pos = sorted({int(x) for x in raw_labels if x >= 0})
            if len(unique_pos) >= 2:
                remap = {old: i for i, old in enumerate(unique_pos)}
                # Compute centroids for positive clusters and assign -1 noise points to nearest cluster
                centroids = {
                    remap[old]: coords[raw_labels == old].mean(axis=0) for old in unique_pos
                }
                assigned = np.empty(n, dtype=int)
                for idx, lbl in enumerate(raw_labels):
                    if lbl >= 0:
                        assigned[idx] = remap[int(lbl)]
                    else:
                        dists = {c_id: float(np.linalg.norm(coords[idx] - cen)) for c_id, cen in centroids.items()}
                        assigned[idx] = min(dists, key=dists.get)  # type: ignore[arg-type]
                labels = assigned
        except Exception as exc:
            logger.info("HDBSCAN fallback to KMeans: %s", exc)

    if labels is None:
        k = max(2, min(8, round(math.sqrt(n / 2))))
        k = min(k, n)
        if k <= 1:
            return np.zeros((n,), dtype=int)
        km = KMeans(n_clusters=k, random_state=42, n_init="auto")
        labels = km.fit_predict(coords).astype(int)

    return labels


def _fallback_cluster_label(cluster_papers: list[Paper], cluster_idx: int, use_en: bool) -> str:
    discs = [
        p.primary_discipline.strip()
        for p in cluster_papers
        if p.primary_discipline and p.primary_discipline not in ("General", "Auto-detect")
    ]
    if discs:
        top_disc = Counter(discs).most_common(1)[0][0]
        return top_disc[:24] if use_en else top_disc[:12]
    return f"Cluster {cluster_idx + 1}" if use_en else f"知識星團 {cluster_idx + 1}"


async def _name_clusters_with_llm(
    db: AsyncSession,
    *,
    user_id: str,
    profile: UserProfile | None,
    clusters_data: list[dict[str, Any]],
) -> dict[int, str]:
    lang = resolve_user_lang(profile)
    use_en = is_english(lang)
    fallback = {
        c["cluster_index"]: _fallback_cluster_label(c["papers"], c["cluster_index"], use_en)
        for c in clusters_data
    }
    if not clusters_data:
        return fallback

    prefs = get_effective_model_prefs(profile)
    digest_lines = []
    for c in clusters_data:
        reps = "; ".join(
            f"《{p.title[:80]}》({p.primary_discipline})" for p in c["papers"][:5]
        )
        digest_lines.append(f"- cluster_index={c['cluster_index']} ({len(c['papers'])} papers): {reps}")

    try:
        res = await model_router.complete(
            task_type="macro_overview",
            prompt=build_cluster_naming_prompt("\n".join(digest_lines), lang=lang),
            system_prompt=get_cluster_naming_system_prompt(lang),
            prefs=prefs,
            response_schema=ClusterNamingBatchSchema.model_json_schema(),
            db=db,
            user_id=user_id,
        )
        raw = res.text.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        parsed = json.loads(raw)
        for item in parsed.get("clusters", []):
            idx = int(item.get("cluster_index", -1))
            lbl = str(item.get("label") or "").strip()
            if idx in fallback and lbl:
                fallback[idx] = lbl[:40]
    except ModelConfigError:
        pass
    except Exception as exc:
        logger.info("Cluster naming fallback used: %s", exc)
    return fallback


def _get_coords_for_mode(paper: Paper, view_mode: ViewMode) -> tuple[float | None, float | None]:
    if view_mode == "domain":
        return paper.nebula_x, paper.nebula_y
    if view_mode == "structure":
        return paper.nebula_struct_x, paper.nebula_struct_y
    return paper.nebula_hybrid_x, paper.nebula_hybrid_y


def _set_coords_for_mode(
    paper: Paper,
    view_mode: ViewMode,
    x: float,
    y: float,
    cluster_id: int | None = None,
) -> None:
    rx = round(float(x), 3)
    ry = round(float(y), 3)
    if view_mode == "domain":
        paper.nebula_x = rx
        paper.nebula_y = ry
        if cluster_id is not None:
            paper.nebula_cluster_id = int(cluster_id)
    elif view_mode == "structure":
        paper.nebula_struct_x = rx
        paper.nebula_struct_y = ry
        if cluster_id is not None:
            paper.nebula_struct_cluster_id = int(cluster_id)
    else:
        paper.nebula_hybrid_x = rx
        paper.nebula_hybrid_y = ry
        if cluster_id is not None:
            paper.nebula_hybrid_cluster_id = int(cluster_id)


def _get_cluster_id_for_mode(paper: Paper, view_mode: ViewMode) -> int | None:
    if view_mode == "domain":
        return paper.nebula_cluster_id
    if view_mode == "structure":
        return paper.nebula_struct_cluster_id
    return paper.nebula_hybrid_cluster_id


async def _ensure_view_layout(
    db: AsyncSession,
    *,
    user_id: str,
    profile: UserProfile | None,
    papers: list[Paper],
    skeletons_by_id: dict[str, PaperSkeleton],
    view_mode: ViewMode,
    weight: float,
    force_recompute: bool = False,
) -> list[NebulaCluster]:
    existing_clusters = list(
        (
            await db.execute(
                select(NebulaCluster)
                .where(NebulaCluster.user_id == user_id, NebulaCluster.view_mode == view_mode)
                .order_by(NebulaCluster.cluster_index.asc())
            )
        )
        .scalars()
        .all()
    )

    if not papers:
        if existing_clusters:
            await db.execute(
                delete(NebulaCluster).where(
                    NebulaCluster.user_id == user_id, NebulaCluster.view_mode == view_mode
                )
            )
            await db.commit()
        return []

    X = _prepare_view_matrix(papers, skeletons_by_id, view_mode=view_mode, weight=weight)
    n = len(papers)
    saved = None if force_recompute else _load_saved_reducer(user_id, view_mode)

    need_full_fit = (
        force_recompute
        or saved is None
        or saved.get("vector_dim") != int(X.shape[1])
        or (saved.get("mode_kind") == "pca" and n >= 15)
        or (n > 1.5 * max(1, int(saved.get("fitted_count", 0))))
        or (view_mode == "hybrid" and abs(float(saved.get("weight", 0.5)) - weight) > 0.05)
    )

    # Check if we actually have all existing coordinates when doing incremental
    missing_indices: list[int] = []
    existing_coords_list: list[np.ndarray] = []
    for idx, p in enumerate(papers):
        cx, cy = _get_coords_for_mode(p, view_mode)
        if cx is None or cy is None:
            missing_indices.append(idx)
        else:
            existing_coords_list.append(np.array([cx, cy], dtype=np.float64))

    if not need_full_fit and len(missing_indices) == 0 and existing_clusters:
        return existing_clusters

    if not need_full_fit and saved is not None and len(missing_indices) < n:
        # Incremental projection: existing papers stay 100% frozen at their exact coordinates!
        if missing_indices:
            new_pts = _transform_with_reducer(saved, X[missing_indices])
            occupied = list(existing_coords_list)
            for local_i, paper_idx in enumerate(missing_indices):
                nudged = _nudge_new_point(new_pts[local_i], occupied, paper_idx)
                occupied.append(nudged)
                # Assign to nearest existing cluster centroid if available
                cid = 0
                if existing_clusters:
                    cid = min(
                        existing_clusters,
                        key=lambda c: math.hypot(nudged[0] - c.center_x, nudged[1] - c.center_y),
                    ).cluster_index
                    for cl in existing_clusters:
                        if cl.cluster_index == cid:
                            cl.paper_count += 1
                            break
                _set_coords_for_mode(papers[paper_idx], view_mode, nudged[0], nudged[1], cid)

            await db.commit()
            if existing_clusters:
                return existing_clusters

        # If coordinates existed (or just populated) but clusters weren't created yet, name them
        coords_arr = np.array(
            [[_get_coords_for_mode(p, view_mode)[0] or 0.0, _get_coords_for_mode(p, view_mode)[1] or 0.0] for p in papers],
            dtype=np.float64,
        )
        labels = _cluster_2d_points(coords_arr)
        for p, lbl in zip(papers, labels):
            cx, cy = _get_coords_for_mode(p, view_mode)
            _set_coords_for_mode(p, view_mode, cx or 0.0, cy or 0.0, int(lbl))
        return await _rebuild_clusters(db, user_id, profile, papers, coords_arr, labels, view_mode)

    # Full fit path (initial build, >=15 UMAP upgrade, >1.5x growth, or manual recompute)
    prev_coords_by_id: dict[str, tuple[float, float]] = {}
    for p in papers:
        cx, cy = _get_coords_for_mode(p, view_mode)
        if cx is not None and cy is not None:
            prev_coords_by_id[p.id] = (float(cx), float(cy))

    reducer, raw_coords, mode_kind = _fit_umap_or_pca(X)
    norm_coords, mean_vec, scale_val = _normalize_canvas_coords(raw_coords)
    if mode_kind == "pca" and n >= 2:
        norm_coords = _repel_overlapping_points(norm_coords, min_sep=68.0, steps=40)

    paper_ids = [p.id for p in papers]
    aligned_coords, rot_mat, shift_vec = _procrustes_align(norm_coords, paper_ids, prev_coords_by_id)

    labels = _cluster_2d_points(aligned_coords)
    for idx, p in enumerate(papers):
        _set_coords_for_mode(
            p,
            view_mode,
            aligned_coords[idx, 0],
            aligned_coords[idx, 1],
            int(labels[idx]),
        )

    _save_reducer(
        user_id,
        view_mode,
        {
            "mode_kind": mode_kind,
            "reducer": reducer,
            "fitted_count": n,
            "vector_dim": int(X.shape[1]),
            "mean": mean_vec,
            "scale": scale_val,
            "rot": rot_mat,
            "shift": shift_vec,
            "fitted_paper_ids": paper_ids,
            "weight": float(weight),
        },
    )

    return await _rebuild_clusters(db, user_id, profile, papers, aligned_coords, labels, view_mode)


async def _rebuild_clusters(
    db: AsyncSession,
    user_id: str,
    profile: UserProfile | None,
    papers: list[Paper],
    coords: np.ndarray,
    labels: np.ndarray,
    view_mode: ViewMode,
) -> list[NebulaCluster]:
    await db.execute(
        delete(NebulaCluster).where(
            NebulaCluster.user_id == user_id, NebulaCluster.view_mode == view_mode
        )
    )

    by_cluster: dict[int, list[tuple[Paper, np.ndarray]]] = {}
    for p, pt, lbl in zip(papers, coords, labels):
        by_cluster.setdefault(int(lbl), []).append((p, pt))

    cluster_inputs: list[dict[str, Any]] = []
    centroids: dict[int, tuple[float, float]] = {}
    for cid, items in sorted(by_cluster.items()):
        pts = np.vstack([pt for _, pt in items])
        cen = pts.mean(axis=0)
        centroids[cid] = (float(cen[0]), float(cen[1]))
        # Sort representative papers closest to centroid
        ordered = sorted(items, key=lambda x: float(np.linalg.norm(x[1] - cen)))
        cluster_inputs.append({"cluster_index": cid, "papers": [p for p, _ in ordered]})

    names = await _name_clusters_with_llm(
        db, user_id=user_id, profile=profile, clusters_data=cluster_inputs
    )

    created: list[NebulaCluster] = []
    for entry in cluster_inputs:
        cid = entry["cluster_index"]
        cx, cy = centroids[cid]
        cl = NebulaCluster(
            user_id=user_id,
            view_mode=view_mode,
            cluster_index=cid,
            label=names.get(cid, f"Group {cid + 1}"),
            center_x=round(cx, 3),
            center_y=round(cy, 3),
            paper_count=len(entry["papers"]),
        )
        db.add(cl)
        created.append(cl)

    await db.commit()
    for cl in created:
        await db.refresh(cl)
    return created


def _compute_insight_coords(
    card: InsightCard,
    paper_coords_by_id: dict[str, dict[str, tuple[float, float]]],
    edges_by_card: dict[str, list[str]],
    card_idx: int,
) -> dict[str, tuple[float, float]]:
    linked_pids = edges_by_card.get(card.id) or list((card.content_json or {}).get("source_paper_ids") or [])
    out: dict[str, tuple[float, float]] = {}
    for mode in ("domain", "structure", "hybrid"):
        pts = [
            paper_coords_by_id[pid][mode]
            for pid in linked_pids
            if pid in paper_coords_by_id and mode in paper_coords_by_id[pid]
        ]
        if pts:
            mx = sum(p[0] for p in pts) / len(pts)
            my = sum(p[1] for p in pts) / len(pts)
            angle = (card_idx * 1.37 + 0.6) * math.pi
            offset = 34.0
            out[mode] = (round(mx + math.cos(angle) * offset, 3), round(my + math.sin(angle) * offset, 3))
        else:
            if mode == "domain":
                out[mode] = (float(card.nebula_x or 0.0), float(card.nebula_y or 0.0))
            elif mode == "structure":
                out[mode] = (
                    float(card.nebula_struct_x if card.nebula_struct_x is not None else (card.nebula_x or 0.0)),
                    float(card.nebula_struct_y if card.nebula_struct_y is not None else (card.nebula_y or 0.0)),
                )
            else:
                out[mode] = (
                    float(card.nebula_hybrid_x if card.nebula_hybrid_x is not None else (card.nebula_x or 0.0)),
                    float(card.nebula_hybrid_y if card.nebula_hybrid_y is not None else (card.nebula_y or 0.0)),
                )
    return out


async def _assemble_nebula_response(
    db: AsyncSession,
    *,
    user_id: str,
    papers: list[Paper],
    clusters_by_mode: dict[str, list[NebulaCluster]],
    view_mode: ViewMode,
    weight: float,
) -> dict[str, Any]:
    paper_ids = [p.id for p in papers]
    hooks: dict[str, str] = {}
    if paper_ids:
        art_res = await db.execute(
            select(PaperArtifact).where(
                PaperArtifact.paper_id.in_(paper_ids),
                PaperArtifact.user_id == user_id,
                PaperArtifact.layer_type == "macro_overview",
            )
        )
        for art in art_res.scalars().all():
            if art.content_json and art.content_json.get("one_line_hook"):
                hooks[art.paper_id] = str(art.content_json["one_line_hook"])

    cluster_label_lookup: dict[str, dict[int, str]] = {}
    for m, clist in clusters_by_mode.items():
        cluster_label_lookup[m] = {c.cluster_index: c.label for c in clist}

    paper_coords_by_id: dict[str, dict[str, tuple[float, float]]] = {}
    nodes: list[dict[str, Any]] = []
    for p in papers:
        dx = float(p.nebula_x or 0.0)
        dy = float(p.nebula_y or 0.0)
        sx = float(p.nebula_struct_x if p.nebula_struct_x is not None else dx)
        sy = float(p.nebula_struct_y if p.nebula_struct_y is not None else dy)
        hx = float(p.nebula_hybrid_x if p.nebula_hybrid_x is not None else (dx + sx) / 2.0)
        hy = float(p.nebula_hybrid_y if p.nebula_hybrid_y is not None else (dy + sy) / 2.0)

        paper_coords_by_id[p.id] = {
            "domain": (dx, dy),
            "structure": (sx, sy),
            "hybrid": (hx, hy),
        }

        if view_mode == "domain":
            ax, ay = dx, dy
            cid = p.nebula_cluster_id
        elif view_mode == "structure":
            ax, ay = sx, sy
            cid = p.nebula_struct_cluster_id
        else:
            if abs(weight - 0.5) <= 0.02:
                ax, ay = hx, hy
            else:
                ax = round((1.0 - weight) * dx + weight * sx, 3)
                ay = round((1.0 - weight) * dy + weight * sy, 3)
            cid = p.nebula_hybrid_cluster_id

        c_lbl = cluster_label_lookup.get(view_mode, {}).get(cid or 0, "") if cid is not None else ""
        nodes.append(
            {
                "id": p.id,
                "node_type": "paper",
                "title": p.title,
                "primary_discipline": p.primary_discipline,
                "lifecycle_stage": p.lifecycle_stage,
                "source_type": p.source_type,
                "card_type": None,
                "macro_hook": hooks.get(p.id),
                "abstract": (p.abstract or "")[:400],
                "content_md": "",
                "content_json": None,
                "published_year": p.published_year,
                "venue": p.venue or "",
                "x": ax,
                "y": ay,
                "domain_x": dx,
                "domain_y": dy,
                "struct_x": sx,
                "struct_y": sy,
                "hybrid_x": hx,
                "hybrid_y": hy,
                "cluster_id": cid,
                "domain_cluster_id": p.nebula_cluster_id,
                "struct_cluster_id": p.nebula_struct_cluster_id,
                "hybrid_cluster_id": p.nebula_hybrid_cluster_id,
                "cluster_label": c_lbl,
                "source_paper_ids": [],
                "created_at": p.created_at,
            }
        )

    insights = list(
        (
            await db.execute(
                select(InsightCard)
                .where(InsightCard.user_id == user_id)
                .order_by(InsightCard.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    edges = list(
        (
            await db.execute(
                select(GraphEdge)
                .where(GraphEdge.user_id == user_id)
                .order_by(GraphEdge.created_at.desc())
            )
        )
        .scalars()
        .all()
    )

    edges_by_card: dict[str, list[str]] = {}
    block_ids = {e.anchor_block_id for e in edges if e.anchor_block_id}
    blocks_by_id: dict[str, PaperBlock] = {}
    if block_ids:
        blk_rows = (
            await db.execute(select(PaperBlock).where(PaperBlock.id.in_(block_ids)))
        ).scalars().all()
        blocks_by_id = {b.id: b for b in blk_rows}

    for e in edges:
        if e.source_node_type == "insight_card" and e.target_node_type == "paper":
            edges_by_card.setdefault(e.source_node_id, []).append(e.target_node_id)
        elif e.target_node_type == "insight_card" and e.source_node_type == "paper":
            edges_by_card.setdefault(e.target_node_id, []).append(e.source_node_id)

    for idx, card in enumerate(insights):
        coords_map = _compute_insight_coords(card, paper_coords_by_id, edges_by_card, idx)
        dx, dy = coords_map["domain"]
        sx, sy = coords_map["structure"]
        hx, hy = coords_map["hybrid"]
        if view_mode == "domain":
            ax, ay = dx, dy
        elif view_mode == "structure":
            ax, ay = sx, sy
        else:
            ax = round((1.0 - weight) * dx + weight * sx, 3) if abs(weight - 0.5) > 0.02 else hx
            ay = round((1.0 - weight) * dy + weight * sy, 3) if abs(weight - 0.5) > 0.02 else hy

        src_ids = list(
            dict.fromkeys(
                edges_by_card.get(card.id)
                or list((card.content_json or {}).get("source_paper_ids") or [])
            )
        )
        nodes.append(
            {
                "id": card.id,
                "node_type": "insight_card",
                "title": card.title,
                "primary_discipline": "Insight Card",
                "lifecycle_stage": "transformed",
                "source_type": card.card_type,
                "card_type": card.card_type,
                "macro_hook": None,
                "abstract": "",
                "content_md": card.content_md,
                "content_json": card.content_json,
                "published_year": None,
                "venue": "",
                "x": ax,
                "y": ay,
                "domain_x": dx,
                "domain_y": dy,
                "struct_x": sx,
                "struct_y": sy,
                "hybrid_x": hx,
                "hybrid_y": hy,
                "cluster_id": None,
                "domain_cluster_id": None,
                "struct_cluster_id": None,
                "hybrid_cluster_id": None,
                "cluster_label": "",
                "source_paper_ids": src_ids,
                "created_at": card.created_at,
            }
        )

    serialized_clusters_by_mode = {
        m: [
            {
                "id": c.id,
                "view_mode": c.view_mode,
                "cluster_index": c.cluster_index,
                "label": c.label,
                "center_x": c.center_x,
                "center_y": c.center_y,
                "paper_count": c.paper_count,
            }
            for c in clist
        ]
        for m, clist in clusters_by_mode.items()
    }

    serialized_edges = []
    for e in edges:
        blk = blocks_by_id.get(e.anchor_block_id) if e.anchor_block_id else None
        serialized_edges.append(
            {
                "id": e.id,
                "source_node_type": e.source_node_type,
                "source_node_id": e.source_node_id,
                "target_node_type": e.target_node_type,
                "target_node_id": e.target_node_id,
                "relation_type": e.relation_type,
                "anchor_block_id": e.anchor_block_id,
                "anchor_excerpt": (blk.content_md[:180] if blk else None),
                "anchor_page_number": (blk.page_number if blk else None),
                "weight": e.weight,
                "explanation_md": e.explanation_md,
                "is_user_verified": e.is_user_verified,
                "created_at": e.created_at,
            }
        )

    return {
        "view_mode": view_mode,
        "weight": round(float(weight), 3),
        "paper_count": len(papers),
        "insight_count": len(insights),
        "nodes": nodes,
        "clusters": serialized_clusters_by_mode.get(view_mode, []),
        "clusters_by_mode": serialized_clusters_by_mode,
        "edges": serialized_edges,
    }


async def get_nebula_graph(
    db: AsyncSession,
    user_id: str,
    *,
    view_mode: ViewMode = "domain",
    w: float | None = None,
    auto_layout: bool = True,
) -> dict[str, Any]:
    """Pure service function returning complete 2D Nebula nodes, clusters, and graph_edges."""
    resolved_w = (
        0.0
        if view_mode == "domain" and w is None
        else 1.0
        if view_mode == "structure" and w is None
        else (0.5 if w is None else max(0.0, min(1.0, float(w))))
    )
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()

    papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id, Paper.parse_status == "ready")
                .order_by(Paper.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    paper_ids = [p.id for p in papers]
    skeletons_by_id: dict[str, PaperSkeleton] = {}
    if paper_ids:
        skels = (
            await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(paper_ids)))
        ).scalars().all()
        skeletons_by_id = {s.paper_id: s for s in skels}

    clusters_by_mode: dict[str, list[NebulaCluster]] = {}
    if auto_layout:
        for mode_item, mode_w in (("domain", 0.0), ("structure", 1.0), ("hybrid", 0.5)):
            clusters_by_mode[mode_item] = await _ensure_view_layout(
                db,
                user_id=user_id,
                profile=profile,
                papers=papers,
                skeletons_by_id=skeletons_by_id,
                view_mode=mode_item,  # type: ignore[arg-type]
                weight=mode_w,
                force_recompute=False,
            )
    else:
        for mode_item in ("domain", "structure", "hybrid"):
            clusters_by_mode[mode_item] = list(
                (
                    await db.execute(
                        select(NebulaCluster)
                        .where(NebulaCluster.user_id == user_id, NebulaCluster.view_mode == mode_item)
                        .order_by(NebulaCluster.cluster_index.asc())
                    )
                )
                .scalars()
                .all()
            )

    return await _assemble_nebula_response(
        db,
        user_id=user_id,
        papers=papers,
        clusters_by_mode=clusters_by_mode,
        view_mode=view_mode,
        weight=resolved_w,
    )


async def recompute_nebula_graph(
    db: AsyncSession,
    user_id: str,
    *,
    view_mode: Literal["all", "domain", "structure", "hybrid"] = "all",
    w: float = 0.5,
) -> dict[str, Any]:
    """Force-refit UMAP/PCA projections and cluster names with orientation alignment."""
    profile = (
        await db.execute(select(UserProfile).where(UserProfile.user_id == user_id))
    ).scalar_one_or_none()
    papers = list(
        (
            await db.execute(
                select(Paper)
                .where(Paper.user_id == user_id, Paper.parse_status == "ready")
                .order_by(Paper.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    paper_ids = [p.id for p in papers]
    skeletons_by_id: dict[str, PaperSkeleton] = {}
    if paper_ids:
        skels = (
            await db.execute(select(PaperSkeleton).where(PaperSkeleton.paper_id.in_(paper_ids)))
        ).scalars().all()
        skeletons_by_id = {s.paper_id: s for s in skels}

    modes_to_run: list[tuple[ViewMode, float]]
    if view_mode == "all":
        modes_to_run = [("domain", 0.0), ("structure", 1.0), ("hybrid", w)]
    elif view_mode == "domain":
        modes_to_run = [("domain", 0.0)]
    elif view_mode == "structure":
        modes_to_run = [("structure", 1.0)]
    else:
        modes_to_run = [("hybrid", w)]

    clusters_by_mode: dict[str, list[NebulaCluster]] = {}
    for m, mw in modes_to_run:
        clusters_by_mode[m] = await _ensure_view_layout(
            db,
            user_id=user_id,
            profile=profile,
            papers=papers,
            skeletons_by_id=skeletons_by_id,
            view_mode=m,
            weight=mw,
            force_recompute=True,
        )

    for m in ("domain", "structure", "hybrid"):
        if m not in clusters_by_mode:
            clusters_by_mode[m] = list(
                (
                    await db.execute(
                        select(NebulaCluster)
                        .where(NebulaCluster.user_id == user_id, NebulaCluster.view_mode == m)
                        .order_by(NebulaCluster.cluster_index.asc())
                    )
                )
                .scalars()
                .all()
            )

    active_mode: ViewMode = "domain" if view_mode == "all" else view_mode
    active_w = 0.0 if active_mode == "domain" else (1.0 if active_mode == "structure" else w)
    return await _assemble_nebula_response(
        db,
        user_id=user_id,
        papers=papers,
        clusters_by_mode=clusters_by_mode,
        view_mode=active_mode,
        weight=active_w,
    )


async def _verify_node_ownership(
    db: AsyncSession,
    user_id: str,
    node_type: str,
    node_id: str,
) -> bool:
    if node_type == "paper":
        row = (
            await db.execute(select(Paper.id).where(Paper.id == node_id, Paper.user_id == user_id))
        ).scalar_one_or_none()
        return row is not None
    if node_type == "insight_card":
        row = (
            await db.execute(
                select(InsightCard.id).where(InsightCard.id == node_id, InsightCard.user_id == user_id)
            )
        ).scalar_one_or_none()
        return row is not None
    return False


async def create_or_delete_graph_edge(
    db: AsyncSession,
    user_id: str,
    *,
    action: Literal["create", "delete"] = "create",
    edge_id: str | None = None,
    source_node_type: str = "paper",
    source_node_id: str | None = None,
    target_node_type: str = "paper",
    target_node_id: str | None = None,
    relation_type: str = "isomorphic_to",
    anchor_block_id: str | None = None,
    weight: float = 0.85,
    explanation_md: str = "",
) -> dict[str, Any]:
    """Create or delete a user-verified graph edge strictly scoped to user_id."""
    if action == "delete":
        if edge_id:
            edge = (
                await db.execute(
                    select(GraphEdge).where(GraphEdge.id == edge_id, GraphEdge.user_id == user_id)
                )
            ).scalar_one_or_none()
        elif source_node_id and target_node_id:
            edge = (
                await db.execute(
                    select(GraphEdge).where(
                        GraphEdge.user_id == user_id,
                        GraphEdge.source_node_id == source_node_id,
                        GraphEdge.target_node_id == target_node_id,
                    )
                )
            ).scalar_one_or_none()
        else:
            raise ValueError("刪除關聯邊需提供 edge_id 或來源／目標節點 ID")

        if not edge:
            raise LookupError("找不到此關聯連線或無權限操作")
        deleted_id = edge.id
        await db.delete(edge)
        await db.commit()
        return {"deleted": True, "edge_id": deleted_id}

    if not source_node_id or not target_node_id:
        raise ValueError("建立關聯邊需提供 source_node_id 與 target_node_id")
    if source_node_id == target_node_id and source_node_type == target_node_type:
        raise ValueError("無法將節點連回自身")

    src_ok = await _verify_node_ownership(db, user_id, source_node_type, source_node_id)
    tgt_ok = await _verify_node_ownership(db, user_id, target_node_type, target_node_id)
    if not src_ok or not tgt_ok:
        raise LookupError("來源或目標節點不存在或無權限存取")

    if anchor_block_id:
        blk_ok = (
            await db.execute(
                select(PaperBlock.id)
                .join(Paper, PaperBlock.paper_id == Paper.id)
                .where(PaperBlock.id == anchor_block_id, Paper.user_id == user_id)
            )
        ).scalar_one_or_none()
        if not blk_ok:
            anchor_block_id = None

    edge = GraphEdge(
        user_id=user_id,
        source_node_type=source_node_type,
        source_node_id=source_node_id,
        target_node_type=target_node_type,
        target_node_id=target_node_id,
        relation_type=relation_type,
        anchor_block_id=anchor_block_id,
        weight=max(0.0, min(1.0, float(weight))),
        explanation_md=explanation_md.strip(),
        is_user_verified=True,
    )
    db.add(edge)
    await db.commit()
    await db.refresh(edge)
    return {
        "deleted": False,
        "edge": {
            "id": edge.id,
            "source_node_type": edge.source_node_type,
            "source_node_id": edge.source_node_id,
            "target_node_type": edge.target_node_type,
            "target_node_id": edge.target_node_id,
            "relation_type": edge.relation_type,
            "anchor_block_id": edge.anchor_block_id,
            "anchor_excerpt": None,
            "anchor_page_number": None,
            "weight": edge.weight,
            "explanation_md": edge.explanation_md,
            "is_user_verified": edge.is_user_verified,
            "created_at": edge.created_at,
        },
    }
