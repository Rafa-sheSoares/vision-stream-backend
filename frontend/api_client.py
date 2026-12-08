"""HTTP and hardened WebSocket client helpers for VisionStream Streamlit UI."""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import urlparse

import requests
import websocket


class VisionStreamClient:
    """Thin client around VisionStream REST and WebSocket endpoints."""

    def __init__(self, base_url: str, token: str | None = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token
        self._session = requests.Session()
        host = urlparse(self.base_url).hostname or ""
        if host in ("localhost", "127.0.0.1", "::1") or "." not in host:
            self._session.trust_env = False

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers: dict[str, str] = {}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if extra:
            headers.update(extra)
        return headers

    def ws_url(self) -> str:
        parsed = urlparse(self.base_url)
        scheme = "wss" if parsed.scheme == "https" else "ws"
        return f"{scheme}://{parsed.netloc}/ws"

    def health(self) -> tuple[bool, dict[str, Any]]:
        try:
            res = self._session.get(f"{self.base_url}/health", timeout=2.5)
            return res.ok, res.json()
        except Exception as exc:  # noqa: BLE001
            return False, {"error": str(exc)}

    def login(self, email: str, password: str) -> tuple[int, dict[str, Any]]:
        res = self._session.post(
            f"{self.base_url}/api/v1/auth/login",
            json={"email": email, "password": password},
            timeout=5,
        )
        return res.status_code, res.json()

    def register(
        self, name: str, email: str, password: str, role: str
    ) -> tuple[int, dict[str, Any]]:
        res = self._session.post(
            f"{self.base_url}/api/v1/auth/register",
            json={"name": name, "email": email, "password": password, "role": role},
            timeout=5,
        )
        return res.status_code, res.json()

    def logout(self) -> tuple[int, dict[str, Any]]:
        res = self._session.post(
            f"{self.base_url}/api/v1/auth/logout",
            headers=self._headers(),
            timeout=5,
        )
        return res.status_code, res.json()

    def me(self) -> tuple[int, dict[str, Any]]:
        res = self._session.get(
            f"{self.base_url}/api/v1/auth/me",
            headers=self._headers(),
            timeout=5,
        )
        return res.status_code, res.json()

    def list_projects(
        self, name: str = "", category: str = ""
    ) -> tuple[int, dict[str, Any]]:
        params: dict[str, str] = {}
        if name.strip():
            params["name"] = name.strip()
        if category.strip():
            params["category"] = category.strip()
        res = self._session.get(
            f"{self.base_url}/api/v1/projects",
            headers=self._headers(),
            params=params,
            timeout=5,
        )
        return res.status_code, res.json()

    def create_project(
        self, name: str, description: str, category: str
    ) -> tuple[int, dict[str, Any]]:
        res = self._session.post(
            f"{self.base_url}/api/v1/projects",
            headers=self._headers(),
            json={
                "name": name,
                "description": description or None,
                "category": category or None,
            },
            timeout=5,
        )
        return res.status_code, res.json()

    def update_project(
        self, project_id: str, name: str, description: str, category: str
    ) -> tuple[int, dict[str, Any]]:
        res = self._session.patch(
            f"{self.base_url}/api/v1/projects/{project_id}",
            headers=self._headers(),
            json={
                "name": name,
                "description": description or None,
                "category": category or None,
            },
            timeout=5,
        )
        return res.status_code, res.json()

    def delete_project(self, project_id: str) -> tuple[int, dict[str, Any]]:
        res = self._session.delete(
            f"{self.base_url}/api/v1/projects/{project_id}",
            headers=self._headers(),
            timeout=5,
        )
        if res.status_code == 204:
            return 204, {"status": "deleted"}
        return res.status_code, res.json()

    def upload_media(
        self, project_id: str, file_name: str, content_type: str, file_bytes: bytes
    ) -> tuple[int, dict[str, Any]]:
        files = {"file": (file_name, file_bytes, content_type)}
        data = {"projectId": project_id}
        res = self._session.post(
            f"{self.base_url}/api/v1/media",
            headers=self._headers(),
            data=data,
            files=files,
            timeout=10,
        )
        return res.status_code, res.json()

    def upload_sample_scene(
        self, project_id: str, theme: str = "traffic"
    ) -> tuple[int, dict[str, Any]]:
        res = self._session.post(
            f"{self.base_url}/api/v1/media/sample",
            headers=self._headers(),
            json={"projectId": project_id, "theme": theme},
            timeout=5,
        )
        return res.status_code, res.json()

    def list_media(self, project_id: str | None = None) -> tuple[int, dict[str, Any]]:
        params = {"projectId": project_id} if project_id else {}
        res = self._session.get(
            f"{self.base_url}/api/v1/media",
            headers=self._headers(),
            params=params,
            timeout=5,
        )
        return res.status_code, res.json()

    def reprocess_media(self, media_id: str) -> tuple[int, dict[str, Any]]:
        res = self._session.post(
            f"{self.base_url}/api/v1/media/{media_id}/reprocess",
            headers=self._headers(),
            timeout=5,
        )
        return res.status_code, res.json()

    def fetch_original_asset(self, media_id: str) -> tuple[int, bytes, str]:
        res = self._session.get(
            f"{self.base_url}/api/v1/media/{media_id}/original",
            headers=self._headers(),
            timeout=5,
        )
        return res.status_code, res.content, res.headers.get("X-Cache", "MISS")

    def fetch_svg_asset(self, media_id: str) -> tuple[int, str, str]:
        res = self._session.get(
            f"{self.base_url}/api/v1/media/{media_id}/svg",
            headers=self._headers(),
            timeout=5,
        )
        return res.status_code, res.text, res.headers.get("X-Cache", "MISS")

    def diagnostics(self) -> tuple[int, dict[str, Any]]:
        res = self._session.get(
            f"{self.base_url}/api/v1/system/diagnostics",
            headers=self._headers(),
            timeout=5,
        )
        return res.status_code, res.json()

    def set_fault_simulation(
        self,
        simulated_failures: int | None = None,
        circuit_state: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        payload: dict[str, Any] = {}
        if simulated_failures is not None:
            payload["simulatedFailures"] = simulated_failures
        if circuit_state is not None:
            payload["circuitState"] = circuit_state
        res = self._session.post(
            f"{self.base_url}/api/v1/system/fault-simulation",
            headers=self._headers(),
            json=payload,
            timeout=5,
        )
        return res.status_code, res.json()

    def prometheus_metrics(self) -> tuple[int, str]:
        res = self._session.get(f"{self.base_url}/metrics", timeout=5)
        return res.status_code, res.text

    def probe_websocket(
        self,
        action: dict[str, Any] | None = None,
        origin: str = "http://localhost:8501",
        use_query_token: bool = False,
    ) -> dict[str, Any]:
        target = self.ws_url()
        headers: list[str] = []
        if use_query_token and self.token:
            target = f"{target}?token={self.token}"
        elif self.token:
            headers.append(f"Authorization: Bearer {self.token}")

        ws: websocket.WebSocket | None = None
        try:
            ws = websocket.create_connection(
                target,
                header=headers,
                origin=origin,
                timeout=3.0,
                http_proxy_host=None,
            )
            welcome = json.loads(ws.recv())
            frames = [welcome]
            if action:
                ws.send(json.dumps(action))
                reply = json.loads(ws.recv())
                frames.append(reply)
            return {"connected": True, "frames": frames}
        except websocket.WebSocketBadStatusException as exc:
            return {
                "connected": False,
                "status_code": exc.status_code,
                "reason": str(exc),
            }
        except Exception as exc:  # noqa: BLE001
            return {"connected": False, "reason": str(exc)}
        finally:
            if ws is not None:
                try:
                    ws.close()
                except Exception:  # noqa: BLE001
                    pass
