<script lang="ts">
  // One quiet line about an agent, beside its lantern, on hover or keyboard
  // focus: name, state and what it is doing. The private view (logged in, or
  // the demo's) adds its task on a second line.
  import type { CityAgent } from "../feed/types";
  import { statusLine, type Display } from "../sim/display";

  let { agent, display, x, y, privateView }: { agent: CityAgent; display: Display; x: number; y: number; privateView: boolean } = $props();

  const task = $derived(privateView ? (display.key === "owner" && agent.question ? agent.question : (agent.task ?? agent.status)) : undefined);
  const left = $derived(Math.max(8, Math.min(x + 12, (typeof window === "undefined" ? 1200 : window.innerWidth) - 340)));
  const top = $derived(Math.max(8, Math.min(y - 30, (typeof window === "undefined" ? 800 : window.innerHeight) - 56)));
</script>

<div class="status" data-testid="city-status" data-key={display.key} style:left="{left}px" style:top="{top}px" role="status">
  <span class="line">
    {#if display.colour}<span class="dot" style:background={display.colour} aria-hidden="true"></span>{/if}{statusLine(agent.name, display)}
  </span>
  {#if task}<span class="task" data-testid="city-status-task">{task}</span>{/if}
</div>

<style>
  .status {
    position: fixed;
    max-width: 330px;
    padding: 3px 9px 4px;
    background: rgba(9, 14, 30, 0.72);
    border-radius: 6px;
    color: rgba(230, 226, 207, 0.9);
    font: 12px/1.35 Georgia, "Times New Roman", serif;
    pointer-events: none;
    z-index: 2;
    white-space: nowrap;
  }
  .line,
  .task {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .task {
    color: rgba(230, 226, 207, 0.6);
    font-size: 11.5px;
  }
  .dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 6px;
    border-radius: 50%;
    vertical-align: 1px;
  }
</style>
