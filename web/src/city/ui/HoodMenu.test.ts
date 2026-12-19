import { render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import HoodMenu from "./HoodMenu.svelte";
import type { HoodEntry } from "./hoods";

// jsdom has no layout: scrolling a row into view is a no-op here.
Element.prototype.scrollIntoView ??= () => {};

const e = (id: string, name: string, extra: Partial<HoodEntry> = {}): HoodEntry => ({ id, name, agents: 2, working: 1, owner: 0, stuck: 0, ...extra });
const many = ["alder", "birch", "cedar", "elm", "hazel", "larch", "maple", "oak", "rowan", "willow"].map((n, i) => e(`p${i}`, n));

describe("HoodMenu", () => {
  it("opens from its control and lists every neighbourhood with its count and marks", async () => {
    const user = userEvent.setup();
    render(HoodMenu, { entries: [e("a", "alder", { owner: 1 }), e("b", "birch", { stuck: 2, agents: 5 })], onPick: () => {}, onClose: () => {} });
    expect(screen.queryByTestId("city-hoods")).toBeNull();
    await user.click(screen.getByTestId("city-hoods-open"));
    const rows = screen.getAllByTestId("city-hood");
    expect(rows.map((r) => r.querySelector(".name")?.textContent)).toEqual(["alder", "birch"]);
    expect(screen.getAllByTestId("city-hood-count").map((c) => c.textContent)).toEqual(["2", "5"]);
    expect(rows[0]?.querySelector("[data-testid=city-hood-owner]")).not.toBeNull();
    expect(rows[1]?.querySelector("[data-testid=city-hood-stuck]")).not.toBeNull();
    // A short list needs no filter box.
    expect(screen.queryByTestId("city-hoods-filter")).toBeNull();
    expect(screen.getByTestId("city-hoods-open")).toHaveAttribute("aria-expanded", "true");
  });

  it("filters a long list as you type, and arrows and Enter pick", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(HoodMenu, { entries: many, open: true, onPick, onClose: () => {} });
    const filter = await screen.findByTestId("city-hoods-filter");
    await vi.waitFor(() => expect(document.activeElement).toBe(filter));
    await user.keyboard("r");
    expect(screen.getAllByTestId("city-hood").map((r) => r.querySelector(".name")?.textContent)).toEqual(["rowan", "alder", "birch", "cedar", "larch"]);
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ name: "birch" }));
  });

  it("wraps with the arrows, picks with a tap, and closes with Escape", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(HoodMenu, { entries: many.slice(0, 3), open: true, current: "p1", onPick, onClose });
    const list = await screen.findByRole("listbox");
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
    // Opens on the neighbourhood last flown to.
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("birch");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("alder");
    await user.click(screen.getAllByTestId("city-hood")[2] as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ name: "cedar" }));
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId("city-hoods")).toBeNull();
  });

  it("follows the projects live: a row that goes leaves the list", async () => {
    const view = render(HoodMenu, { entries: many.slice(0, 3), open: true, onPick: () => {}, onClose: () => {} });
    expect(screen.getAllByTestId("city-hood")).toHaveLength(3);
    await view.rerender({ entries: many.slice(1, 3) });
    expect(screen.getAllByTestId("city-hood").map((r) => r.querySelector(".name")?.textContent)).toEqual(["birch", "cedar"]);
    await view.rerender({ entries: [] });
    expect(screen.getByTestId("city-hoods")).toHaveTextContent("No neighbourhoods yet.");
  });

  it("does not focus the filter on a touch screen, so no keyboard covers the list", async () => {
    render(HoodMenu, { entries: many, open: true, touch: true, onPick: () => {}, onClose: () => {} });
    const list = await screen.findByRole("listbox");
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
  });
});
