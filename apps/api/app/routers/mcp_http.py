import json
import logging
from typing import Any

import anyio
from anyio.abc import TaskStatus
from mcp.server.streamable_http import StreamableHTTPServerTransport
from mcp.server.transport_security import TransportSecuritySettings

from app.core import database as db_mod
from app.core.config import settings
from app.mcp_server import (
    create_mcp_server,
    current_client_name,
    current_principal,
    current_transport,
)
from app.services.mcp import McpAuthError, authenticate_mcp_token

logger = logging.getLogger(__name__)

_LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient", ""}
_LOCAL_HOST_HEADERS = {"127.0.0.1", "localhost", "[::1]", "::1", "testserver", "test"}


async def _send_json_error(send: Any, status_code: int, detail: str) -> None:
    body = json.dumps({"detail": detail}, ensure_ascii=False).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status_code,
            "headers": [
                (b"content-type", b"application/json; charset=utf-8"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


def _extract_headers(scope: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    for raw_k, raw_v in scope.get("headers", []):
        k = raw_k.decode("latin-1").lower()
        v = raw_v.decode("latin-1")
        out[k] = v
    return out


def _is_local_host_header(host_header: str) -> bool:
    if not host_header:
        return True
    clean = host_header.strip().lower()
    if clean.startswith("["):
        host_only = clean.split("]", 1)[0] + "]"
    else:
        host_only = clean.split(":", 1)[0]
    return host_only in _LOCAL_HOST_HEADERS


class McpStreamableHttpApp:
    """Stateless ASGI handler for /mcp with Localhost-Only Guard & Bearer token auth."""

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            return

        client = scope.get("client")
        client_host = (client[0] if client else "") or ""
        headers = _extract_headers(scope)
        host_header = headers.get("host", "")

        if not settings.MCP_ALLOW_REMOTE:
            if client_host not in _LOCAL_HOSTS or not _is_local_host_header(host_header):
                await _send_json_error(
                    send,
                    403,
                    "MCP HTTP endpoint is restricted to localhost (127.0.0.1 / ::1) connections.",
                )
                return

        auth_header = headers.get("authorization", "")
        if not auth_header.lower().startswith("bearer "):
            await _send_json_error(send, 401, "Missing Bearer MCP access token.")
            return
        raw_token = auth_header[7:].strip()

        try:
            async with db_mod.AsyncSessionLocal() as db:
                principal = await authenticate_mcp_token(db, raw_token)
        except McpAuthError as exc:
            await _send_json_error(send, 401, str(exc))
            return

        client_name = (
            headers.get("x-mcp-client")
            or headers.get("user-agent")
            or "http-client"
        )[:120]

        p_tok = current_principal.set(principal)
        t_tok = current_transport.set("http")
        c_tok = current_client_name.set(client_name)

        server = create_mcp_server()
        http_transport = StreamableHTTPServerTransport(
            mcp_session_id=None,
            is_json_response_enabled=True,
            event_store=None,
            security_settings=TransportSecuritySettings(
                enable_dns_rebinding_protection=False
            ),
        )

        async def _run_stateless_server(
            *, task_status: TaskStatus[None] = anyio.TASK_STATUS_IGNORED
        ) -> None:
            async with http_transport.connect() as (read_stream, write_stream):
                task_status.started()
                try:
                    await server.run(
                        read_stream,
                        write_stream,
                        server.create_initialization_options(),
                        stateless=True,
                    )
                except Exception as exc:
                    logger.debug("Stateless MCP HTTP server ended: %s", exc)

        try:
            async with anyio.create_task_group() as tg:
                await tg.start(_run_stateless_server)
                try:
                    await http_transport.handle_request(scope, receive, send)
                finally:
                    with anyio.CancelScope(shield=True):
                        await http_transport.terminate()
                    tg.cancel_scope.cancel()
        finally:
            current_principal.reset(p_tok)
            current_transport.reset(t_tok)
            current_client_name.reset(c_tok)


mcp_http_asgi_app = McpStreamableHttpApp()
