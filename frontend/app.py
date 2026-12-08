"""VisionStream interactive control plane built with Streamlit 1.68."""

from __future__ import annotations

import os
from typing import Any

import pandas as pd
import streamlit as st

from api_client import VisionStreamClient

st.set_page_config(
    page_title="VisionStream control plane",
    page_icon=":material/visibility:",
    layout="wide",
)

DEMO_ACCOUNTS: dict[str, tuple[str, str]] = {
    "Admin (full access)": ("admin@visionstream.dev", "Vision@2026"),
    "Analyst (projects + media)": ("analyst@visionstream.dev", "Vision@2026"),
    "Viewer (read-only RBAC)": ("viewer@visionstream.dev", "Vision@2026"),
}

if "api_url" not in st.session_state:
    st.session_state.api_url = os.environ.get("VISIONSTREAM_API_URL", "http://localhost:3000")
if "token" not in st.session_state:
    st.session_state.token = None
if "user" not in st.session_state:
    st.session_state.user = None
if "flash_notice" not in st.session_state:
    st.session_state.flash_notice = None
if "ws_probe_result" not in st.session_state:
    st.session_state.ws_probe_result = None

client = VisionStreamClient(st.session_state.api_url, st.session_state.token)
api_online, health_payload = client.health()

# Auto-sign-in as Analyst on first visit when backend is online so the studio works immediately
if api_online and st.session_state.token is None and not st.session_state.get("manual_signout"):
    code, body = client.login("analyst@visionstream.dev", "Vision@2026")
    if code == 200:
        st.session_state.token = body["token"]
        st.session_state.user = body["user"]
        client = VisionStreamClient(st.session_state.api_url, st.session_state.token)

# ---------------------------------------------------------------------------
# Sidebar: Connection, 1-click RBAC switcher, Manual Auth & Token Revocation
# ---------------------------------------------------------------------------
with st.sidebar:
    st.subheader(":material/visibility: VisionStream")
    st.caption("Event-driven computer vision, CQRS, hardened WebSockets, and observability.")

    api_input = st.text_input(
        "Backend API URL",
        value=st.session_state.api_url,
        key="sidebar_api_url",
    )
    if api_input.rstrip("/") != st.session_state.api_url:
        st.session_state.api_url = api_input.rstrip("/")
        st.rerun()

    if api_online:
        st.badge("Backend online", icon=":material/check_circle:", color="green")
    else:
        st.badge("Backend unreachable", icon=":material/error:", color="red")
        st.caption("Start the backend with `npm start` or `npm run dev` on port 3000.")

    st.divider()
    st.markdown("**Quick RBAC role switch**")
    st.caption("Switch between seeded JWT roles in one click to test permissions live.")

    for label, (demo_email, demo_pwd) in DEMO_ACCOUNTS.items():
        is_current = bool(
            st.session_state.user and st.session_state.user.get("email") == demo_email
        )
        btn_type = "primary" if is_current else "secondary"
        if st.button(
            label,
            key=f"demo_btn_{demo_email}",
            type=btn_type,
            icon=":material/verified_user:" if is_current else ":material/login:",
            width="stretch",
            disabled=not api_online,
        ):
            code, body = client.login(demo_email, demo_pwd)
            if code == 200:
                st.session_state.token = body["token"]
                st.session_state.user = body["user"]
                st.session_state.manual_signout = False
                st.session_state.flash_notice = (
                    "success",
                    f"Signed in as {body['user']['name']} ({body['user']['role']}).",
                )
                st.rerun()
            else:
                st.error(body.get("error", {}).get("message", "Login failed."), title="Sign-in error")

    if st.session_state.user:
        user = st.session_state.user
        with st.container(border=True):
            st.markdown(f"**{user['name']}**")
            role_color = (
                "violet"
                if user["role"] == "admin"
                else "blue"
                if user["role"] == "analyst"
                else "orange"
            )
            st.badge(f"Role: {user['role']}", icon=":material/shield_person:", color=role_color)
            st.caption(user["email"])
            perms = ", ".join(user.get("permissions", []))
            st.caption(f"Permissions: `{perms}`")

            if st.button(
                "Revoke JWT (denylist logout)",
                icon=":material/block:",
                width="stretch",
                disabled=not api_online,
            ):
                l_code, l_body = client.logout()
                st.session_state.token = None
                st.session_state.user = None
                st.session_state.manual_signout = True
                if l_code == 200:
                    st.session_state.flash_notice = (
                        "info",
                        f"Session jti {l_body.get('jti', '')[:8]}... added to token denylist.",
                    )
                st.rerun()

    with st.expander("Custom sign in or register", icon=":material/person_add:"):
        auth_mode = st.segmented_control(
            "Account mode",
            options=["Sign in", "Register"],
            default="Sign in",
            required=True,
            key="custom_auth_mode",
        )
        if auth_mode == "Sign in":
            with st.form("custom_login_form"):
                l_email = st.text_input("Email address", placeholder="you@visionstream.dev")
                l_password = st.text_input("Password", type="password")
                submitted = st.form_submit_button("Sign in", width="stretch", disabled=not api_online)
                if submitted:
                    code, body = client.login(l_email, l_password)
                    if code == 200:
                        st.session_state.token = body["token"]
                        st.session_state.user = body["user"]
                        st.session_state.manual_signout = False
                        st.rerun()
                    else:
                        st.error(
                            body.get("error", {}).get("message", "Invalid credentials."),
                            title="Sign-in failed",
                        )
        else:
            with st.form("custom_register_form"):
                r_name = st.text_input("Full name", placeholder="Rafaela Soares")
                r_email = st.text_input("Email address", placeholder="rafaela@visionstream.dev")
                r_password = st.text_input("Password (min 6 chars)", type="password")
                r_role = st.selectbox("Role", options=["analyst", "viewer", "admin"])
                reg_submit = st.form_submit_button(
                    "Create account", width="stretch", disabled=not api_online
                )
                if reg_submit:
                    code, body = client.register(r_name, r_email, r_password, r_role)
                    if code == 201:
                        st.session_state.token = body["token"]
                        st.session_state.user = body["user"]
                        st.session_state.manual_signout = False
                        st.rerun()
                    else:
                        st.error(
                            body.get("error", {}).get("message", "Registration failed."),
                            title="Could not create account",
                        )

# ---------------------------------------------------------------------------
# Main Header & Global Flash Feedback
# ---------------------------------------------------------------------------
st.title("VisionStream control plane")
st.caption(
    "Clean Architecture backend with CQRS dual stores, transactional outbox, idempotent inbox, "
    "YOLOS annotated SVG vision worker, circuit breaker resilience, and hardened WebSockets."
)

if st.session_state.flash_notice:
    kind, msg = st.session_state.flash_notice
    st.session_state.flash_notice = None
    if kind == "success":
        st.success(msg, icon=":material/check_circle:")
    elif kind == "warning":
        st.warning(msg, icon=":material/warning:")
    else:
        st.info(msg, icon=":material/info:")

if not api_online:
    st.error(
        "The backend API is not reachable right now. Start `npm start` in the project root and click rerun.",
        title="Backend connection required",
        icon=":material/cloud_off:",
    )
    st.stop()

if not st.session_state.token:
    st.info(
        "Pick one of the seeded RBAC demo roles in the sidebar (Admin, Analyst, or Viewer) or sign in with your own account.",
        title="Authentication required",
        icon=":material/lock:",
    )
    st.stop()

# Fetch live diagnostics once for top KPI strip
diag_code, diag = client.diagnostics()
if diag_code == 401:
    st.session_state.token = None
    st.session_state.user = None
    st.warning("Your JWT expired or was revoked. Please sign in again.", title="Session ended")
    st.rerun()

if diag_code == 200:
    k1, k2, k3, k4 = st.columns(4)
    with k1, st.container(border=True):
        st.metric(
            "CQRS read projections",
            diag["cqrsReadStore"]["readProjections"],
            help="Eventual-consistency projections materialized via idempotent inbox.",
        )
    with k2, st.container(border=True):
        cache_hits = diag["storageAndEdgeCache"]["cacheHits"]
        cache_misses = diag["storageAndEdgeCache"]["cacheMisses"]
        total_lookups = cache_hits + cache_misses
        hit_rate = f"{(cache_hits / total_lookups * 100):.0f}%" if total_lookups else "0%"
        st.metric(
            "Edge cache hit rate",
            hit_rate,
            help=f"Hits: {cache_hits} | Misses: {cache_misses}",
        )
    with k3, st.container(border=True):
        cb_state = diag["circuitBreaker"]["state"]
        st.metric(
            "AI circuit breaker",
            cb_state,
            help=f"Trips: {diag['circuitBreaker']['totalTrips']} | DLQ items: {diag['eventBus']['dlqCount']}",
        )
    with k4, st.container(border=True):
        ws_info = diag.get("websocketHub", {})
        st.metric(
            "WebSocket security blocks",
            sum(ws_info.get("securityRejections", {}).values())
            if isinstance(ws_info.get("securityRejections"), dict)
            else 0,
            help="Total blocked CSWSH origins, unauthorized tokens, and DoS handshakes.",
        )

section = st.segmented_control(
    "Workspace view",
    options=[
        ":material/image_search: Vision studio",
        ":material/folder_managed: Projects & RBAC",
        ":material/bolt: Resilience & WebSocket lab",
        ":material/monitoring: CQRS & Prometheus metrics",
    ],
    default=":material/image_search: Vision studio",
    required=True,
    label_visibility="collapsed",
    key="workspace_view_nav",
)

# ---------------------------------------------------------------------------
# View 1: Vision Studio (Upload, Async Processing, Side-by-Side Annotated SVG)
# ---------------------------------------------------------------------------
if section == ":material/image_search: Vision studio":
    p_code, p_body = client.list_projects()
    projects: list[dict[str, Any]] = p_body.get("items", []) if p_code == 200 else []

    if not projects:
        st.warning(
            "You do not have any projects yet. Open 'Projects & RBAC' to create your first workspace.",
            title="No projects available",
        )
    else:
        project_map = {f"{p['name']} ({p.get('category') or 'General'})": p["id"] for p in projects}

        with st.container(border=True):
            st.subheader(":material/cloud_upload: Asynchronous binary image ingestion")
            st.caption(
                "Uploads validate binary magic bytes (PNG, JPEG, WebP, GIF up to 10 MiB / 16 MP), "
                "persist atomically with a transactional outbox event, and return `HTTP 202 Accepted`."
            )

            col_proj, col_sample1, col_sample2 = st.columns([2.2, 1, 1], vertical_alignment="bottom")
            with col_proj:
                selected_proj_label = st.selectbox(
                    "Target project workspace",
                    options=list(project_map.keys()),
                    key="studio_project_select",
                )
                target_project_id = project_map[selected_proj_label]
            with col_sample1:
                if st.button(
                    "Generate traffic scene",
                    icon=":material/directions_car:",
                    width="stretch",
                ):
                    s_code, s_body = client.upload_sample_scene(target_project_id, "traffic")
                    if s_code == 202:
                        st.toast(f"Accepted media {s_body['mediaId'][:8]}... (HTTP 202)")
                    else:
                        st.error(
                            s_body.get("error", {}).get("message", "Sample upload rejected."),
                            title=f"HTTP {s_code}",
                        )
            with col_sample2:
                if st.button(
                    "Generate retail scene",
                    icon=":material/storefront:",
                    width="stretch",
                ):
                    s_code, s_body = client.upload_sample_scene(target_project_id, "retail")
                    if s_code == 202:
                        st.toast(f"Accepted media {s_body['mediaId'][:8]}... (HTTP 202)")
                    else:
                        st.error(
                            s_body.get("error", {}).get("message", "Sample upload rejected."),
                            title=f"HTTP {s_code}",
                        )

            uploaded = st.file_uploader(
                "Upload a real PNG, JPEG, WebP, or GIF image (or try uploading a renamed text file to test HTTP 415 magic-byte rejection)",
                type=None,
                key="binary_media_uploader",
            )
            if uploaded is not None:
                if st.button(
                    f"Submit '{uploaded.name}' to async vision pipeline",
                    type="primary",
                    icon=":material/rocket_launch:",
                ):
                    u_code, u_body = client.upload_media(
                        target_project_id,
                        uploaded.name,
                        uploaded.type or "application/octet-stream",
                        uploaded.getvalue(),
                    )
                    if u_code == 202:
                        st.success(
                            f"Accepted with HTTP 202! Media ID `{u_body['mediaId']}` queued via Outbox event `{u_body['eventId']}`.",
                            title="Upload accepted",
                        )
                    else:
                        err = u_body.get("error", {})
                        st.error(
                            f"[{err.get('code', 'ERROR')}] {err.get('message', 'Upload failed.')}",
                            title=f"Rejected with HTTP {u_code}",
                        )

        @st.fragment(run_every="3s")
        def render_live_media_gallery(active_project_id: str) -> None:
            m_code, m_body = client.list_media(active_project_id)
            items: list[dict[str, Any]] = m_body.get("items", []) if m_code == 200 else []

            header_row = st.container(horizontal=True, vertical_alignment="center")
            with header_row:
                st.subheader(":material/gallery_thumbnail: Processed media & annotated SVG inspector")
                if st.button("Refresh now", icon=":material/refresh:", key="manual_gallery_refresh"):
                    st.rerun(scope="fragment")

            if not items:
                st.info(
                    "No images in this project yet. Upload an image or click 'Generate traffic scene' above.",
                    title="Empty gallery",
                )
                return

            options_map = {
                f"{item['fileName']} — [{item['status']}] (v{item['version']})": item
                for item in items
            }
            chosen_label = st.selectbox(
                "Select media item to inspect",
                options=list(options_map.keys()),
                key="media_inspector_select",
            )
            selected = options_map[chosen_label]

            meta_cols = st.columns([1.2, 1.2, 1.2, 1.4], vertical_alignment="center")
            with meta_cols[0]:
                status_color = (
                    "green"
                    if selected["status"] == "PROCESSED"
                    else "red"
                    if selected["status"] == "ERROR"
                    else "orange"
                )
                st.badge(
                    f"Status: {selected['status']}",
                    icon=":material/check_circle:"
                    if selected["status"] == "PROCESSED"
                    else ":material/sync:",
                    color=status_color,
                )
            with meta_cols[1]:
                st.caption(
                    f"Dimensions: **{selected['width']}x{selected['height']}** (`{selected['mimeType']}`)"
                )
            with meta_cols[2]:
                st.caption(f"Model: `{selected.get('modelUsed') or 'pending'}`")
            with meta_cols[3]:
                if st.button(
                    "Reprocess with AI worker",
                    icon=":material/replay:",
                    key=f"reproc_{selected['mediaId']}",
                    width="stretch",
                ):
                    r_code, r_body = client.reprocess_media(selected["mediaId"])
                    if r_code == 202:
                        st.toast(f"Reprocessing queued (event {r_body['eventId'][:8]}...)")
                        st.rerun(scope="fragment")
                    else:
                        st.error(
                            r_body.get("error", {}).get("message", "Reprocess denied."),
                            title=f"HTTP {r_code}",
                        )

            if selected["status"] == "ERROR":
                st.error(
                    selected.get("errorMessage") or "AI worker failed after retries.",
                    title="Processing failed (routed to Dead Letter Queue)",
                )

            left_col, right_col = st.columns(2)
            with left_col, st.container(border=True):
                o_code, orig_bytes, orig_cache = client.fetch_original_asset(selected["mediaId"])
                st.markdown(
                    f"**Original binary asset** :{('green' if orig_cache == 'HIT' else 'orange')}-badge[X-Cache: {orig_cache}]"
                )
                if o_code == 200:
                    st.image(
                        orig_bytes,
                        caption=f"{selected['fileName']} ({selected['sizeBytes']} bytes)",
                        width="stretch",
                        alt=f"Original uploaded scene {selected['fileName']}",
                    )

            with right_col, st.container(border=True):
                if selected["status"] == "PROCESSED":
                    s_code, svg_text, svg_cache = client.fetch_svg_asset(selected["mediaId"])
                    st.markdown(
                        f"**Annotated SVG overlay** :{('green' if svg_cache == 'HIT' else 'orange')}-badge[X-Cache: {svg_cache}]"
                    )
                    if s_code == 200:
                        st.image(
                            svg_text,
                            caption=f"{len(selected.get('detections', []))} objects detected by {selected.get('modelUsed')}",
                            width="stretch",
                            alt=f"Annotated SVG bounding boxes for {selected['fileName']}",
                        )
                        st.download_button(
                            "Download annotated SVG",
                            data=svg_text,
                            file_name=f"annotated-{selected['mediaId'][:8]}.svg",
                            mime="image/svg+xml",
                            icon=":material/download:",
                        )
                else:
                    st.markdown("**Annotated SVG overlay**")
                    st.info(
                        "Annotated SVG will appear automatically once status reaches PROCESSED.",
                        title=f"Current status: {selected['status']}",
                    )

            detections = selected.get("detections", [])
            if detections:
                rows = [
                    {
                        "Label": d["label"],
                        "Confidence": f"{d['confidence'] * 100:.0f}%",
                        "X min": d["box"]["xmin"],
                        "Y min": d["box"]["ymin"],
                        "X max": d["box"]["xmax"],
                        "Y max": d["box"]["ymax"],
                    }
                    for d in detections
                ]
                st.dataframe(
                    pd.DataFrame(rows),
                    hide_index=True,
                    alt=f"Detected objects and bounding box coordinates for {selected['fileName']}",
                )

        render_live_media_gallery(target_project_id)

# ---------------------------------------------------------------------------
# View 2: Projects CRUD & RBAC Enforcement
# ---------------------------------------------------------------------------
elif section == ":material/folder_managed: Projects & RBAC":
    col_list, col_create = st.columns([1.6, 1])

    with col_create, st.container(border=True):
        st.subheader(":material/create_new_folder: Create project")
        st.caption("Requires `projects:write` permission (`Viewer` role will receive `HTTP 403`).")
        with st.form("create_project_form", clear_on_submit=True):
            p_name = st.text_input("Project name", placeholder="Autonomous Drone Inspection")
            p_cat = st.text_input("Category", placeholder="Aerospace AI")
            p_desc = st.text_area(
                "Description",
                placeholder="High-resolution frame object detection workspace",
            )
            if st.form_submit_button("Create project", type="primary", width="stretch"):
                c_code, c_body = client.create_project(p_name, p_desc, p_cat)
                if c_code == 201:
                    st.session_state.flash_notice = (
                        "success",
                        f"Project '{c_body['name']}' created (HTTP 201).",
                    )
                    st.rerun()
                else:
                    err = c_body.get("error", {})
                    st.error(
                        f"[{err.get('code', 'ERROR')}] {err.get('message', 'Request failed.')}",
                        title=f"HTTP {c_code}",
                    )

    with col_list, st.container(border=True):
        st.subheader(":material/folder_open: Your isolated workspaces")
        f_col1, f_col2 = st.columns(2)
        with f_col1:
            q_name = st.text_input("Filter by name", placeholder="Traffic...")
        with f_col2:
            q_cat = st.text_input("Filter by category", placeholder="Retail AI...")

        p_code, p_data = client.list_projects(q_name, q_cat)
        items = p_data.get("items", []) if p_code == 200 else []

        if not items:
            st.info("No matching projects found for this user.", title="No projects")
        else:
            for proj in items:
                with st.container(border=True):
                    top_c1, top_c2 = st.columns([3, 1], vertical_alignment="center")
                    with top_c1:
                        st.markdown(f"**{proj['name']}**")
                        if proj.get("category"):
                            st.badge(proj["category"], color="blue")
                        if proj.get("description"):
                            st.caption(proj["description"])
                    with top_c2:
                        if st.button(
                            "Delete",
                            key=f"del_proj_{proj['id']}",
                            icon=":material/delete:",
                            width="stretch",
                        ):
                            d_code, d_body = client.delete_project(proj["id"])
                            if d_code == 204:
                                st.session_state.flash_notice = (
                                    "success",
                                    f"Deleted project '{proj['name']}'.",
                                )
                                st.rerun()
                            else:
                                err = d_body.get("error", {})
                                st.error(
                                    f"[{err.get('code')}] {err.get('message')}",
                                    title=f"Delete blocked (HTTP {d_code})",
                                )

# ---------------------------------------------------------------------------
# View 3: Resilience (Circuit Breaker, Retries, DLQ) & Hardened WebSocket Lab
# ---------------------------------------------------------------------------
elif section == ":material/bolt: Resilience & WebSocket lab":
    res_col, ws_col = st.columns(2)

    with res_col, st.container(border=True):
        st.subheader(":material/health_and_safety: AI worker fault-tolerance lab")
        st.caption(
            "Test exponential backoff retries, Dead Letter Queue routing, and the Circuit Breaker "
            "(`CLOSED` -> `OPEN` -> `HALF_OPEN` -> `CLOSED`)."
        )

        if diag_code == 200:
            cb = diag["circuitBreaker"]
            eb = diag["eventBus"]
            sim_left = diag["aiWorker"]["simulatedFailuresRemaining"]
            st.markdown(
                f"Circuit state: **{cb['state']}** | Consecutive failures: `{cb['consecutiveFailures']}/{cb['failureThreshold']}` "
                f"|Queued simulated failures: `{sim_left}` | Retries so far: `{eb['retriedCount']}` | DLQ count: `{eb['dlqCount']}`"
            )

        b1, b2, b3 = st.columns(3)
        with b1:
            if st.button("Inject 1 transient failure", width="stretch", icon=":material/warning:"):
                f_code, f_body = client.set_fault_simulation(simulated_failures=1)
                if f_code == 200:
                    st.success(
                        "Next AI attempt will fail once, then recover automatically via retry!",
                        title="Transient fault armed",
                    )
                else:
                    st.error(f_body.get("error", {}).get("message", "Denied."), title=f"HTTP {f_code}")
        with b2:
            if st.button("Inject 4 failures (trip DLQ)", width="stretch", icon=":material/dangerous:"):
                f_code, f_body = client.set_fault_simulation(simulated_failures=4)
                if f_code == 200:
                    st.warning(
                        "Next upload will exhaust 3 retries, trip the Circuit Breaker OPEN, and enter the DLQ.",
                        title="Persistent fault armed",
                    )
                else:
                    st.error(f_body.get("error", {}).get("message", "Denied."), title=f"HTTP {f_code}")
        with b3:
            if st.button("Heal & close circuit", width="stretch", icon=":material/healing:"):
                f_code, _ = client.set_fault_simulation(simulated_failures=0, circuit_state="CLOSED")
                if f_code == 200:
                    st.session_state.flash_notice = (
                        "success",
                        "Simulated failures cleared and Circuit Breaker reset to CLOSED.",
                    )
                    st.rerun()

        if diag_code == 200 and diag["eventBus"]["recentDlq"]:
            st.markdown("**Recent Dead Letter Queue (DLQ) entries**")
            dlq_rows = [
                {
                    "Queue": d["queue"],
                    "Event ID": d["envelope"]["eventId"][:12],
                    "Attempts": d["attempts"],
                    "Reason": d["reason"],
                    "Failed at": d["failedAt"],
                }
                for d in diag["eventBus"]["recentDlq"]
            ]
            st.dataframe(
                pd.DataFrame(dlq_rows),
                hide_index=True,
                alt="Dead letter queue messages that exhausted retry attempts",
            )

    with ws_col, st.container(border=True):
        st.subheader(":material/cable: Hardened WebSocket (`/ws`) security probe")
        st.caption(
            "Verify real-time JWT handshake, `ping`/`pong`, RBAC `admin_broadcast`, "
            "anti-CSWSH `Origin` validation, and query-token rejection."
        )

        w1, w2 = st.columns(2)
        with w1:
            if st.button("Valid handshake + ping", icon=":material/sync_alt:", width="stretch"):
                st.session_state.ws_probe_result = client.probe_websocket(action={"action": "ping"})
            if st.button(
                "Simulate CSWSH evil Origin",
                icon=":material/gpp_bad:",
                width="stretch",
            ):
                st.session_state.ws_probe_result = client.probe_websocket(
                    origin="https://evil-attacker.example"
                )
        with w2:
            if st.button(
                "Test admin_broadcast RBAC",
                icon=":material/campaign:",
                width="stretch",
            ):
                st.session_state.ws_probe_result = client.probe_websocket(
                    action={"action": "admin_broadcast", "message": "Hello from Streamlit control plane"}
                )
            if st.button(
                "Simulate leaked ?token= URL",
                icon=":material/link_off:",
                width="stretch",
            ):
                st.session_state.ws_probe_result = client.probe_websocket(use_query_token=True)

        if st.session_state.ws_probe_result is not None:
            res = st.session_state.ws_probe_result
            if res.get("connected"):
                st.success("WebSocket handshake accepted on `/ws`.", title="Connected")
            else:
                st.warning(
                    f"Upgrade rejected at HTTP handshake layer (status `{res.get('status_code', 'blocked')}`).",
                    title="Security guard triggered",
                )
            st.json(res)

# ---------------------------------------------------------------------------
# View 4: CQRS Dual-Store Telemetry & Prometheus /metrics
# ---------------------------------------------------------------------------
elif section == ":material/monitoring: CQRS & Prometheus metrics":
    if diag_code == 200:
        c1, c2 = st.columns(2)
        with c1, st.container(border=True):
            st.subheader(":material/database: CQRS write store & outbox")
            st.json(diag["cqrsWriteStore"])
        with c2, st.container(border=True):
            st.subheader(":material/table_view: CQRS read store & idempotent inbox")
            st.json(diag["cqrsReadStore"])

        with st.container(border=True):
            st.subheader(":material/timeline: Recent domain event timeline")
            events = diag.get("recentEvents", [])
            if events:
                ev_rows = [
                    {
                        "Timestamp": e["timestamp"],
                        "Event type": e["eventType"],
                        "Event ID": e["eventId"][:12],
                        "Correlation ID": e["correlationId"],
                        "Media ID": str(e.get("data", {}).get("mediaId", "-"))[:12],
                    }
                    for e in events
                ]
                st.dataframe(
                    pd.DataFrame(ev_rows),
                    hide_index=True,
                    alt="Recent domain events flowing across Outbox, Event Bus, and CQRS Read Store",
                )
            else:
                st.caption("No events recorded yet.")

    with st.container(border=True):
        st.subheader(":material/query_stats: Live Prometheus `/metrics` scrape")
        metric_filter = st.text_input(
            "Filter metric lines",
            value="visionstream_",
            placeholder="visionstream_http_requests_total",
        )
        m_code, raw_metrics = client.prometheus_metrics()
        if m_code == 200:
            lines = [
                ln
                for ln in raw_metrics.splitlines()
                if not metric_filter.strip() or metric_filter.strip().lower() in ln.lower()
            ]
            st.code("\n".join(lines[:140]), language="text")
