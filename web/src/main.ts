import "./ui/theme.css";

const target = document.getElementById("app");
if (!target) throw new Error("#app element missing from index.html");

// The city is the main view; the original star map lives on at /stars.
// Each is its own chunk, so neither page downloads the other.
async function boot(el: HTMLElement): Promise<void> {
  const { mount } = await import("svelte");
  if (location.pathname.replace(/\/+$/, "") === "/stars") {
    const { default: App } = await import("./ui/App.svelte");
    mount(App, { target: el });
  } else {
    const { default: CityApp } = await import("./city/ui/CityApp.svelte");
    mount(CityApp, { target: el });
  }
}

void boot(target);
