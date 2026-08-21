declare module "@narumitw/pi-subagents" {
  import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"

  export type SubagentsDependencies = {
    loadStatefulTransport?: () => Promise<unknown>
  }

  export default function subagentsExtension(
    pi: ExtensionAPI,
    dependencies?: SubagentsDependencies,
  ): void
}