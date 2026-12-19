<script lang="ts">
  // The private view's login (docs/city/feed.md, "Logging in"): the owner
  // password, posted once; the session cookie is HttpOnly, so the page reloads
  // and the feed reconnects to the private stream. Logged in, it is a log-out link.
  import { login, logout, type LoginResult } from "../feed/adapter";

  let { private: loggedIn, onDone, onCancel = () => {} }: { private: boolean; onDone: () => void; onCancel?: () => void } = $props();

  let password = $state("");
  let busy = $state(false);
  let result = $state<LoginResult | null>(null);

  const MESSAGE: Record<LoginResult, string> = {
    ok: "",
    wrong: "Wrong password.",
    busy: "Too many tries. Wait a minute.",
    unset: "No password is set on this server.",
    failed: "Could not reach Orion.",
  };

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!password || busy) return;
    busy = true;
    result = await login(password);
    busy = false;
    password = "";
    if (result === "ok") onDone();
  }

  async function out(): Promise<void> {
    await logout();
    onDone();
  }
</script>

{#if loggedIn}
  <button class="linkish" data-testid="city-logout" onclick={out}>log out</button>
{:else}
  <form class="login" data-testid="city-login" onsubmit={submit}>
    <!-- svelte-ignore a11y_autofocus -->
    <input type="password" name="password" autocomplete="current-password" placeholder="password" aria-label="Owner password" bind:value={password} disabled={busy} autofocus onkeydown={(e) => e.key === "Escape" && onCancel()} />
    <button type="submit" disabled={busy || !password}>{busy ? "…" : "log in"}</button>
    {#if result && result !== "ok"}<span class="err" role="alert">{MESSAGE[result]}</span>{/if}
  </form>
{/if}

<style>
  .login {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  input {
    width: 150px;
    padding: 3px 8px;
    border: 1px solid rgba(127, 230, 196, 0.3);
    border-radius: 6px;
    background: rgba(7, 19, 28, 0.8);
    color: #e6e2cf;
    font: 12px Georgia, serif;
  }
  input:focus {
    outline: none;
    border-color: rgba(127, 230, 196, 0.7);
  }
  button {
    border: 0;
    padding: 0;
    background: none;
    font: inherit;
    color: rgba(230, 226, 207, 0.6);
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    color: #e6e2cf;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .err {
    color: #ff8fb0;
  }
  /* Phones: 16px text keeps iOS from zooming the page on focus, and the
     button is a finger-sized target. */
  @media (max-width: 640px), (pointer: coarse) {
    .login {
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    input {
      width: min(220px, 60vw);
      padding: 8px 10px;
      font-size: 16px;
    }
    button {
      padding: 10px 6px;
    }
  }
</style>
