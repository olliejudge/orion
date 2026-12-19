<script lang="ts">
  import { displayOf } from "../sim/display";
  import type { Pick } from "../view/CityView";

  // Task text and branch are private: shown only in the private view (logged in, or the demo's).
  let { pick, privateView, onClose }: { pick: Pick; privateView: boolean; onClose: () => void } = $props();

  const STATE: Record<string, string> = {
    idle: "Idle",
    working: "Working",
    waiting: "Waiting for someone",
    finished: "Finished, heading home",
    stuck: "Stuck",
    offline: "Offline (machine away)",
  };

  const agentState = $derived.by(() => {
    if (pick.kind !== "agent") return "";
    const d = displayOf(pick.agent);
    return `${d.label[0]?.toUpperCase() ?? ""}${d.label.slice(1)}${d.verb ? `, ${d.verb}` : ""}`;
  });
  const left = $derived(Math.max(8, Math.min(pick.x + 14, (typeof window === "undefined" ? 1200 : window.innerWidth) - 290)));
  // Low on a small screen, the card rises to stay on it.
  const top = $derived(Math.max(12, Math.min(pick.y - 20, (typeof window === "undefined" ? 800 : window.innerHeight) - 240)));
</script>

<div class="card" data-testid="city-card" style:left="{left}px" style:top="{top}px" role="dialog" aria-label="Details">
  <button class="close" aria-label="Close" onclick={onClose}>×</button>
  {#if pick.kind === "agent"}
    <div class="kind">{pick.agent.role === "bot" ? "Bot" : "Worker"}</div>
    <h2>{pick.agent.name}</h2>
    <dl>
      <dt>State</dt>
      <dd>{agentState}</dd>
      {#if privateView && pick.agent.needsOwner && pick.agent.question}<dt>Asks</dt><dd class="text">{pick.agent.question}</dd>{/if}
      {#if pick.project}<dt>Project</dt><dd>{pick.project.name}</dd>{/if}
      <dt>Machine</dt>
      <dd>{pick.agent.host}</dd>
      {#if privateView && pick.agent.task}<dt>Task</dt><dd class="text">{pick.agent.task}</dd>{/if}
      {#if privateView && pick.agent.branch}<dt>Branch</dt><dd class="mono">{pick.agent.branch}</dd>{/if}
    </dl>
  {:else}
    <div class="kind">{pick.landmark}</div>
    <h2>{pick.project.name}</h2>
    <dl>
      <dt>State</dt>
      <dd>{STATE[pick.project.state] ?? pick.project.state}</dd>
      <dt>Working</dt>
      <dd>{pick.agents} of {pick.project.agents} agents</dd>
      <dt>Workspaces</dt>
      <dd>{pick.project.workspaces}</dd>
    </dl>
  {/if}
</div>

<style>
  .card {
    position: fixed;
    width: 270px;
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 24px);
    overflow: auto;
    box-sizing: border-box;
    padding: 12px 14px 12px;
    background: rgba(9, 14, 30, 0.82);
    border: 1px solid rgba(127, 230, 196, 0.22);
    border-radius: 10px;
    color: #e6e2cf;
    font: 12.5px/1.4 Georgia, "Times New Roman", serif;
    backdrop-filter: blur(6px);
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.45);
    z-index: 3;
  }
  .kind {
    color: #7fe6c4;
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  h2 {
    margin: 2px 0 8px;
    font-size: 17px;
    font-weight: normal;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 3px 10px;
    margin: 0;
  }
  dt {
    color: rgba(230, 226, 207, 0.55);
  }
  dd {
    margin: 0;
  }
  .text {
    max-height: 6.5em;
    overflow: auto;
  }
  .mono {
    font-family: ui-monospace, monospace;
    font-size: 11.5px;
    word-break: break-all;
  }
  .close {
    position: absolute;
    top: 6px;
    right: 8px;
    border: 0;
    background: none;
    color: inherit;
    font-size: 18px;
    cursor: pointer;
    opacity: 0.6;
  }
  @media (max-width: 640px), (pointer: coarse) {
    .card {
      font-size: 14px;
    }
    .kind,
    .mono {
      font-size: 13px;
    }
    .close {
      top: 2px;
      right: 2px;
      padding: 8px 12px;
      font-size: 22px;
    }
  }
</style>
