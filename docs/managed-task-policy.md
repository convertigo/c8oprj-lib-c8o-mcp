# Managed task execution

Server and shared-user constructor tasks require Linux and a usable
`c8o-agent-sandbox` Landlock helper. On other platforms, or when the helper
cannot confine the command, these tasks return an error before execution.

A local Studio owner may run without kernel confinement, including on macOS.
The host grants this scope only when the JVM is in Studio mode and the caller
has a verified full-author managed/durable MCP token. No Code tokens, missing
identity, server mode and model-supplied scope fields cannot grant it. Studio
credentials can name the local administrator rather than the literal `studio`.
This follows the existing unrestricted authoring rights of that administrator.

Without kernel confinement, native read_file/write_file/edit are also removed:
the constructor reads and writes through its MCP tools only, including legacy.
This is a local-owner exception, not a sandbox for untrusted task content.
The explicit tool list and version check remain in force. On Linux, Landlock
is still used when available. Otherwise the task report and activity include
an explicit warning that the process uses the developer's OS permissions.
The exception applies to both legacy and capability-pack constructors.

The host resolves the helper from `convertigo.agent.sandbox.helper`, the Bridge
project's shipped helper, or `/usr/local/bin/c8o-agent-sandbox`. Tool inputs cannot
select it. A version check requires a managed runtime of a series reviewed in
`node/managed_task_sandbox.cjs` (3.1.x, reviewed with 3.1.0 and 3.1.5; 3.2.x, the
line the Agent Bridge installs since 0.5.0-beta.46, from 3.2.2), or of the line the
Bridge declares (`MANAGED_VIBE_LINE`, read from the Bridge project by the host, never
from a tool input), so a newer Bridge does not leave every constructor refused. A
refusal names the accepted series and the version found. The validation test reads
the Bridge repository's newest release and fails when its line is not a reviewed
series: another minor or major runtime version requires reviewing this policy
before the MCP's next release.

Only the selected project's directory and the task's output/home are writable.
System and runtime directories are readable. The task has its own home, cache
and temporary directory. Landlock restricts filesystem access, not the network.

The generated tool list permits the selected MCP server, task tracking and skill
loading. Legacy constructor tasks also permit native file editing within the
confined directories; capability-pack tasks use their MCP tools for file edits.
Shell, web tools, background processes and nested agents are not enabled.
Profile-specific disabled tool lists further narrow the available MCP tools.

Headless approval is used only with the explicit tool list and verified helper.
It is not a filesystem boundary. Any additional headless launch path must use
the same verified host scope and policy or refuse execution. The browser verifier uses its own API loop
and does not start a headless CLI process.

Validation: `node --test tests/scripts/validate_managed_task_sandbox.cjs` (set
`AGENT_BRIDGE_REPO`, and `AGENT_BRIDGE_REF` for another ref, when the Bridge is not
cloned next to this repository), plus
the constructor tests for both profiles. Mocked Linux tests check command
construction and failure paths; native Linux execution remains a separate
qualification requirement.
