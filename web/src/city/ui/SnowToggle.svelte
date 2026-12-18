<script lang="ts">
  // A quiet snowflake in the corner: switches the snowy theme on and off.
  import { onMount } from "svelte";
  import { snow } from "../look/snow/state";

  let on = $state(snow.on);
  onMount(() => snow.subscribe((v) => (on = v)));
</script>

<button
  class="snow"
  class:on
  data-testid="city-snow"
  aria-pressed={on}
  aria-label={on ? "Stop the snow" : "Let it snow"}
  title={on ? "Stop the snow" : "Let it snow"}
  onclick={() => snow.set(!on)}
>
  <svg viewBox="-12 -12 24 24" width="13" height="13" aria-hidden="true">
    <g stroke="currentColor" stroke-width="1.3" stroke-linecap="round" fill="none">
      {#each [0, 60, 120] as a (a)}
        <g transform="rotate({a})">
          <path d="M0 -10V10M-3 -7.5L0 -5L3 -7.5M-3 7.5L0 5L3 7.5" />
        </g>
      {/each}
    </g>
  </svg>
</button>

<style>
  .snow {
    display: inline-flex;
    align-items: center;
    border: 0;
    padding: 0;
    background: none;
    color: rgba(230, 226, 207, 0.35);
    cursor: pointer;
    transition: color 0.4s;
  }
  .snow.on {
    color: rgba(196, 212, 236, 0.7);
  }
  .snow:hover,
  .snow:focus-visible {
    color: #e6e2cf;
  }
</style>
