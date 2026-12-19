<script lang="ts">
  // The neighbourhood menu: a quiet link among the city's controls that
  // opens a list of every neighbourhood (project) with its live agent count
  // and a mark when one there is stuck or waiting on the owner. Picking one
  // flies the camera there. Arrows and Enter pick, Escape closes; a filter
  // box appears when the list is long. Names and counts only: never a task
  // or a branch, in any view.
  import { tick } from "svelte";
  import { FILTER_FROM, filterHoods, stepActive, type HoodEntry } from "./hoods";

  let {
    entries,
    open = $bindable(false),
    current = null,
    touch = false,
    onPick,
    onClose,
  }: {
    entries: HoodEntry[];
    open?: boolean;
    /** The neighbourhood last flown to: marked in the list. */
    current?: string | null;
    /** A touch screen: the filter box is not focused on open, so no keyboard covers the list. */
    touch?: boolean;
    onPick: (e: HoodEntry) => void;
    /** Closed from inside the menu (Escape): the caller puts focus back on the city. */
    onClose: () => void;
  } = $props();

  let query = $state("");
  let activeId = $state<string | null>(null);
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLUListElement>();

  const filterable = $derived(entries.length >= FILTER_FROM);
  const shown = $derived(filterable ? filterHoods(entries, query) : entries);
  // The active row follows its neighbourhood as rows come and go; else the first.
  const active = $derived(shown.length ? Math.max(0, shown.findIndex((e) => e.id === activeId)) : -1);
  const optId = (id: string): string => `city-hood-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  let wasOpen = false;
  $effect(() => {
    if (open === wasOpen) return;
    wasOpen = open;
    if (!open) return;
    query = "";
    activeId = current;
    void tick().then(() => {
      if (filterable && !touch) input?.focus();
      else list?.focus({ preventScroll: true });
      reveal();
    });
  });

  function reveal(): void {
    const e = shown[active];
    if (e) document.getElementById(optId(e.id))?.scrollIntoView({ block: "nearest" });
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      open = false;
      onClose();
      return;
    }
    if (e.key === "Enter") {
      const pick = shown[active];
      if (pick) {
        e.preventDefault();
        onPick(pick);
      }
      return;
    }
    // In the filter box, Home and End move the caret.
    if ((e.key === "Home" || e.key === "End") && e.target === input) return;
    const next = stepActive(e.key, active, shown.length);
    if (next === null) return;
    e.preventDefault();
    activeId = shown[next]?.id ?? null;
    void tick().then(reveal);
  }

  function agentsLabel(e: HoodEntry): string {
    const parts = [`${e.agents} ${e.agents === 1 ? "agent" : "agents"}`];
    if (e.working) parts.push(`${e.working} working`);
    if (e.owner) parts.push(`${e.owner} waiting on you`);
    if (e.stuck) parts.push(`${e.stuck} stuck`);
    return parts.join(", ");
  }
</script>

<button
  class="toggle"
  class:on={open}
  data-testid="city-hoods-open"
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-controls="city-hoods"
  title="Go to a neighbourhood (N)"
  onclick={() => (open = !open)}>neighbourhoods</button
>

{#if open}
  <div id="city-hoods" class="panel" data-testid="city-hoods" role="dialog" aria-label="Go to a neighbourhood" tabindex="-1" onkeydown={onKey}>
    {#if filterable}
      <input
        bind:this={input}
        bind:value={query}
        oninput={() => (activeId = null)}
        class="filter"
        data-testid="city-hoods-filter"
        type="search"
        placeholder="Filter neighbourhoods"
        aria-label="Filter neighbourhoods"
        autocomplete="off"
        spellcheck="false"
        role="combobox"
        aria-expanded="true"
        aria-controls="city-hoods-list"
        aria-autocomplete="list"
        aria-activedescendant={shown[active] ? optId(shown[active].id) : undefined}
      />
    {/if}
    <ul
      bind:this={list}
      id="city-hoods-list"
      role="listbox"
      tabindex={filterable && !touch ? -1 : 0}
      aria-label="Neighbourhoods"
      aria-activedescendant={!filterable && shown[active] ? optId(shown[active].id) : undefined}
    >
      {#each shown as e, i (e.id)}
        <li
          id={optId(e.id)}
          role="option"
          aria-selected={i === active}
          aria-current={e.id === current ? "location" : undefined}
          class:active={i === active}
          class:current={e.id === current}
          data-testid="city-hood"
          data-hood={e.id}
          onclick={() => onPick(e)}
          onkeydown={() => {}}
          onpointermove={() => (activeId = e.id)}
        >
          <span class="name">{e.name}</span>
          <span class="marks">
            {#if e.owner}<span class="mark owner" data-testid="city-hood-owner" title="{e.owner} waiting on you"></span>{/if}
            {#if e.stuck}<span class="mark stuck" data-testid="city-hood-stuck" title="{e.stuck} stuck"></span>{/if}
          </span>
          <span class="count" data-testid="city-hood-count" title={agentsLabel(e)}>{e.agents}</span>
          <span class="sr-only">{agentsLabel(e)}</span>
        </li>
      {:else}
        <li class="empty" role="presentation">{entries.length ? "No neighbourhood matches." : "No neighbourhoods yet."}</li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .toggle {
    border: 0;
    padding: 0;
    background: none;
    font: inherit;
    color: rgba(230, 226, 207, 0.5);
    cursor: pointer;
  }
  .toggle:hover,
  .toggle.on {
    color: #e6e2cf;
  }
  .toggle:focus-visible {
    outline: 1px solid #e6e2cf;
  }
  .panel {
    position: fixed;
    right: 18px;
    bottom: 38px;
    z-index: 3;
    display: flex;
    flex-direction: column;
    width: 250px;
    max-height: min(62vh, 440px);
    box-sizing: border-box;
    padding: 8px 6px 6px;
    background: rgba(7, 11, 28, 0.86);
    border: 1px solid rgba(230, 226, 207, 0.14);
    border-radius: 6px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    color: rgba(230, 226, 207, 0.78);
    font: 12.5px/1.4 Georgia, "Times New Roman", serif;
  }
  .panel:focus {
    outline: none;
  }
  .filter {
    margin: 0 4px 6px;
    padding: 5px 8px;
    border: 1px solid rgba(230, 226, 207, 0.2);
    border-radius: 4px;
    background: rgba(230, 226, 207, 0.05);
    color: #e6e2cf;
    font: inherit;
  }
  .filter::placeholder {
    color: rgba(230, 226, 207, 0.4);
  }
  .filter:focus {
    outline: none;
    border-color: rgba(255, 196, 120, 0.5);
  }
  ul {
    flex: 1 1 auto;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;
  }
  ul:focus {
    outline: none;
  }
  ul:focus-visible li.active {
    outline: 1px solid rgba(255, 196, 120, 0.45);
    outline-offset: -1px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 4px;
    cursor: pointer;
  }
  li.active {
    background: rgba(255, 190, 110, 0.09);
    color: #f3dcb0;
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .current .name::before {
    content: "";
    display: inline-block;
    width: 4px;
    height: 4px;
    margin: 0 6px 2px 0;
    border-radius: 50%;
    background: #ffc478;
    box-shadow: 0 0 6px rgba(255, 196, 120, 0.8);
  }
  .marks {
    display: inline-flex;
    gap: 3px;
  }
  .mark {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .mark.owner {
    background: #ffb04a;
  }
  .mark.stuck {
    background: #ff3b3b;
  }
  .count {
    min-width: 1.4em;
    color: rgba(230, 226, 207, 0.5);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .empty {
    cursor: default;
    opacity: 0.6;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Phones: a sheet above the controls, finger-sized rows, and a filter
     box at 16px so the browser does not zoom in on it. */
  @media (max-width: 640px), (pointer: coarse) {
    .toggle {
      padding: 10px 6px;
    }
    .panel {
      left: 12px;
      right: 12px;
      bottom: 64px;
      width: auto;
      max-height: min(58vh, 520px);
      font-size: 16px;
    }
    .filter {
      padding: 9px 10px;
      font-size: 16px;
    }
    li {
      min-height: 44px;
      box-sizing: border-box;
      padding: 6px 10px;
    }
    .mark {
      width: 9px;
      height: 9px;
    }
    .count {
      font-size: 14px;
    }
  }
</style>
