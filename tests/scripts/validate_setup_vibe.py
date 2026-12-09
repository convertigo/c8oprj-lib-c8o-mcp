#!/usr/bin/env python3
import argparse
import json
import re
import tempfile
from pathlib import Path

from validate_crud_tools import DEFAULT_MCP_URL, call_tool, wait_for_mcp_ready


ROOT = Path(__file__).resolve().parents[2]


def parse_args():
    parser = argparse.ArgumentParser(description="Validate the local _setupVibe Studio sequence against temporary Vibe homes.")
    parser.add_argument("--mcp-url", default=DEFAULT_MCP_URL)
    parser.add_argument("--resolved-mcp-url", default="http://localhost:18080/convertigo/api/mcp")
    return parser.parse_args()


def assert_true(condition, message):
    if not condition:
        raise RuntimeError(message)


def requestable_execute(mcp_url, requestable, variables):
    result = call_tool(
        mcp_url,
        "requestable-execute",
        {
            "requestable": requestable,
            "variables": variables,
        },
        timeout=120,
    )
    for _ in range(3):
        if (
            isinstance(result, dict)
            and isinstance(result.get("payload"), dict)
            and isinstance(result["payload"].get("result"), dict)
        ):
            result = result["payload"]["result"]
            continue
        if isinstance(result, dict) and "result" in result and isinstance(result["result"], dict):
            result = result["result"]
            continue
        break
    return result


def load_text(path):
    return Path(path).read_text(encoding="utf-8")


def skill_guidance_version(skill_text):
    match = re.search(r"^- Skill guidance version: `([^`]+)`\.", skill_text, flags=re.MULTILINE)
    if not match:
        raise RuntimeError("Generated skill has no guidance version line")
    return match.group(1)


def contains_lines(text, expected_lines):
    for line in expected_lines:
        if line not in text:
            raise RuntimeError(f"Missing expected line: {line}")


def configured_mcp_url(url):
    base, marker, fragment = url.partition("#")
    if re.search(r"(^|[?&])jsonOnly=[^&]*", base, flags=re.IGNORECASE):
        base = re.sub(r"(^|[?&])jsonOnly=[^&]*", r"\1jsonOnly=true", base, count=1, flags=re.IGNORECASE)
    else:
        base += ("&" if "?" in base else "?") + "jsonOnly=true"
    return base + (marker + fragment if marker else "")


def run_case(
    mcp_url,
    vibe_home,
    initial_config,
    replace_config,
    expected_skill_status,
    expected_config_status,
    resolved_mcp_url,
    mcp_token=None,
):
    vibe_home = Path(vibe_home)
    vibe_home.mkdir(parents=True, exist_ok=True)
    if initial_config is not None:
        (vibe_home / "config.toml").write_text(initial_config, encoding="utf-8")

    variables = {
        "vibeHome": str(vibe_home),
        "mcpUrl": resolved_mcp_url,
        "replaceConfig": replace_config,
    }
    if mcp_token is not None:
        variables["mcpToken"] = mcp_token

    result = requestable_execute(
        mcp_url,
        "lib_ConvertigoMCP._setupVibe",
        variables,
    )

    assert_true(result.get("skillStatus") == expected_skill_status, f"Unexpected skillStatus: {result}")
    assert_true(result.get("agentsStatus") == expected_skill_status, f"Unexpected agentsStatus: {result}")
    assert_true(result.get("configStatus") == expected_config_status, f"Unexpected configStatus: {result}")
    assert_true(result.get("resolvedMcpUrl") == resolved_mcp_url, f"Unexpected resolvedMcpUrl: {result}")
    assert_true(result.get("configuredMcpUrl") == configured_mcp_url(resolved_mcp_url), f"Unexpected configuredMcpUrl: {result}")
    assert_true(bool(result.get("tokenConfigured")) == bool(mcp_token), f"Unexpected tokenConfigured: {result}")

    skill_path = Path(result["skillPath"])
    agents_path = Path(result["agentsPath"])
    config_path = vibe_home / "config.toml"
    assert_true(skill_path.exists(), f"Skill file missing: {skill_path}")
    assert_true(agents_path.exists(), f"AGENTS.md missing: {agents_path}")
    assert_true(config_path.exists(), f"Config file missing: {config_path}")

    skill_text = load_text(skill_path)
    contains_lines(
        skill_text,
        [
            "name: convertigo-vibe-generalist",
            "## Harness bootstrap",
            "Harness: Mistral Vibe CLI",
            "`~/.vibe/skills/convertigo-vibe-generalist/SKILL.md`",
            "`Convertigo_requestable-execute`",
            "Vibe runs the tool calls of one message concurrently",
            "MCP arguments are structured values",
            "Skill guidance version:",
            "MCP guidance version",
            "once per agent conversation",
            "On follow-up turns",
            "`convertigo://capabilities`",
            "## Task routes",
            "`new-standard-crud`",
            "`project-review`",
            "`convertigo://guides/start`",
            "`convertigo://guides/crud`",
            "`convertigo://guides/review`",
            "`convertigo://guides/auth`",
            "`convertigo://guides/common/batching`",
            "`convertigo://guides/ngx/smartsource`",
            "## MCP-first rule",
            "## Symbols and secrets",
            "${my.symbol=defaultValue}",
            "Never wait with shell `sleep`",
            "implemented but functionally unvalidated",
            "mobile-builder-build",
            "- Expected local MCP entry: `" + resolved_mcp_url + "`",
        ],
    )
    bootstrap = skill_text.split("## Harness bootstrap", 1)[1].split("\n## ", 1)[0]
    bootstrap_bullets = [line for line in bootstrap.splitlines() if line.startswith("- ")]
    assert_true(len(bootstrap_bullets) <= 30, "The Vibe bootstrap layer should stay under 30 lines")
    assert_true("_setupCodex" not in skill_text, "The Vibe skill must point at _setupVibe only")
    assert_true("mcp__convertigo__" not in skill_text, "Claude tool naming leaked into the Vibe skill")

    agents_text = load_text(agents_path)
    contains_lines(
        agents_text,
        [
            "use the `convertigo-vibe-generalist` skill",
            "Skill guidance version",
            "smallest required MCP resource set",
            "Do not preload the general start guides",
            "Provide model credentials through the process environment",
        ],
    )

    config_text = load_text(config_path)
    # replaceConfig writes an isolated home with the Convertigo skill alone; a user's home gets no new enabled_skills
    # line (without one, Vibe enables every skill), and keeps the list it has
    if replace_config:
        contains_lines(config_text, ['enabled_skills = ["convertigo-vibe-generalist"]'])
    elif "enabled_skills" not in (initial_config or ""):
        assert_true("enabled_skills" not in config_text, "A user's home without enabled_skills must stay without it")
    contains_lines(
        config_text,
        [
            "[[mcp_servers]]",
            'name = "Convertigo"',
            f'url = "{configured_mcp_url(resolved_mcp_url)}"',
            "[mcp_servers.auth]",
            'type = "static"',
            "headers = { ",
            '"X-Convertigo-Guidance-Version" = "' + skill_guidance_version(skill_text) + '"',
            "[tools.Convertigo_project-list]",
            "[tools.Convertigo_requestable-execute]",
            "[tools.Convertigo_databaseobject-tree-apply]",
            "[tools.Convertigo_project-save]",
        ],
    )
    if mcp_token:
        contains_lines(config_text, [f'Authorization = "Bearer {mcp_token}"'])
    assert_true("[mcp_servers.headers]" not in config_text, "Legacy MCP headers table must be migrated under auth")
    assert_true("[mcp_servers.auth.headers]" not in config_text, "MCP headers should use one deterministic inline auth map")
    return result


def main():
    args = parse_args()
    route_catalog = json.loads((ROOT / "resources" / "convertigo_task_routes.json").read_text(encoding="utf-8"))
    resource_index = json.loads((ROOT / "resources" / "resources_index.json").read_text(encoding="utf-8"))
    known_uris = {item.get("uri") for item in resource_index}
    known_uris.update({"convertigo://capabilities", "convertigo://recipes/quickstart"})
    assert_true(route_catalog.get("version") == 1, "Unexpected route catalog version")
    assert_true(len(route_catalog.get("routes", [])) >= 10, "Route catalog is incomplete")
    for route in route_catalog["routes"]:
        assert_true(route.get("id") and route.get("match") and route.get("required"), f"Invalid route: {route}")
        for uri in route.get("required", []) + route.get("fallback", []):
            assert_true(uri in known_uris, f"Unknown route resource: {uri}")
    wait_for_mcp_ready(args.mcp_url, timeout=90)

    with tempfile.TemporaryDirectory(prefix="setup_vibe_") as temp_root:
        base = Path(temp_root)

        run_case(args.mcp_url, base / "empty", None, True, "created", "created", args.resolved_mcp_url)

        initial_without_convertigo = "\n".join(
            [
                'active_model = "mistral-medium-3.5"',
                "include_prompt_detail = true",
                "",
                "[tools.read]",
                'permission = "always"',
                "",
            ]
        )
        run_case(args.mcp_url, base / "patch", initial_without_convertigo, False, "created", "updated", args.resolved_mcp_url)

        initial_replace = "\n".join(
            [
                'active_model = "custom"',
                "",
                "[[mcp_servers]]",
                'name = "Other"',
                'transport = "http"',
                'url = "http://127.0.0.1:1234/mcp"',
                "",
            ]
        )
        run_case(args.mcp_url, base / "replace", initial_replace, True, "created", "updated", args.resolved_mcp_url)

        run_case(
            args.mcp_url,
            base / "query",
            None,
            True,
            "created",
            "created",
            args.resolved_mcp_url + "?transport=managed&jsonOnly=false",
        )

        run_case(
            args.mcp_url,
            base / "token",
            None,
            True,
            "created",
            "created",
            args.resolved_mcp_url,
            mcp_token="eyJhbGciOiJIUzI1NiJ9.invalid.signature",
        )

        invalid_vibe_225_config = "\n".join(
            [
                'active_model = "vibe-thinking"',
                "",
                "[[mcp_servers]]",
                'name = "Convertigo"',
                'transport = "http"',
                'url = "http://localhost:18080/convertigo/api/mcp?jsonOnly=true"',
                "tool_timeout_sec = 180",
                "",
                "[mcp_servers.headers]",
                'X-Custom-Header = "preserved"',
                'X-Convertigo-Guidance-Version = "old"',
                "",
                "[mcp_servers.auth]",
                'type = "static"',
                'api_key_env = "CONVERTIGO_MCP_TOKEN"',
                'api_key_header = "Authorization"',
                'api_key_format = "Bearer {token}"',
                "",
            ]
        )
        migrated = run_case(
            args.mcp_url,
            base / "vibe-225-migration",
            invalid_vibe_225_config,
            False,
            "created",
            "updated",
            args.resolved_mcp_url,
        )
        migrated_config = load_text(migrated["configPath"])
        contains_lines(
            migrated_config,
            [
                'api_key_env = "CONVERTIGO_MCP_TOKEN"',
                'api_key_header = "Authorization"',
                'api_key_format = "Bearer {token}"',
                'X-Custom-Header = "preserved"',
            ],
        )

        stable_home = base / "idempotent"
        run_case(args.mcp_url, stable_home, None, True, "created", "created", args.resolved_mcp_url)
        stable_second = requestable_execute(
            args.mcp_url,
            "lib_ConvertigoMCP._setupVibe",
            {
                "vibeHome": str(stable_home),
                "mcpUrl": args.resolved_mcp_url,
                "replaceConfig": True,
            },
        )
        assert_true(stable_second.get("skillStatus") == "unchanged", f"Second skillStatus should be unchanged: {stable_second}")
        assert_true(stable_second.get("agentsStatus") == "unchanged", f"Second agentsStatus should be unchanged: {stable_second}")
        assert_true(stable_second.get("configStatus") == "unchanged", f"Second configStatus should be unchanged: {stable_second}")

    print(json.dumps({"status": "ok", "validated": "_setupVibe"}, indent=2))


if __name__ == "__main__":
    main()
