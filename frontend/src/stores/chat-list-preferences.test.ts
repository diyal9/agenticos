import { beforeEach, expect, it } from "vitest";
import { useChatListPreferencesStore as store } from "./chat-sidebar-store";
beforeEach(() => {
  store.setState({ groupedByUser: {}, expandedByUser: {}, historyCollapsedByUser: {} });
  localStorage.removeItem("chat-list-preferences");
});
it("defaults to grouped without carrying another signed-in user's choice", () => {
  expect(store.getState().groupedByUser.alice ?? true).toBe(true);
  store.getState().setGrouped("alice", false);
  expect(store.getState().groupedByUser.alice).toBe(false);
  expect(store.getState().groupedByUser.bob ?? true).toBe(true);
  store.getState().setGrouped("bob", true);
  expect(store.getState().groupedByUser.alice).toBe(false);
});
it("restores a user's grouping choice across reloads", async () => {
  store.getState().setGrouped("alice", false);
  const saved = localStorage.getItem("chat-list-preferences");
  expect(saved).toContain("alice");
  store.setState({ groupedByUser: {} });
  localStorage.setItem("chat-list-preferences", saved!);
  await store.persist.rehydrate();
  expect(store.getState().groupedByUser.alice).toBe(false);
});
it("folds the list for everybody until they open it, and keeps that per account", async () => {
  expect(store.getState().expandedByUser.alice ?? false).toBe(false);
  store.getState().setExpanded("alice", true);
  expect(store.getState().expandedByUser.bob ?? false).toBe(false);
  const saved = localStorage.getItem("chat-list-preferences");
  store.setState({ expandedByUser: {} });
  localStorage.setItem("chat-list-preferences", saved!);
  await store.persist.rehydrate();
  expect(store.getState().expandedByUser.alice).toBe(true);
});

it("restores the navigation history disclosure per account and workspace", async () => {
  store.getState().setHistoryCollapsed("alice", "org-a", true);
  store.getState().setHistoryCollapsed("alice", "org-b", false);
  store.getState().setHistoryCollapsed("bob", "org-a", false);
  const saved = localStorage.getItem("chat-list-preferences");
  store.setState({ historyCollapsedByUser: {} });
  localStorage.setItem("chat-list-preferences", saved!);
  await store.persist.rehydrate();
  expect(store.getState().historyCollapsedByUser).toEqual({
    alice: { "org-a": true, "org-b": false },
    bob: { "org-a": false },
  });
});

it("keeps existing list preferences when loading storage from before the navigation disclosure", async () => {
  localStorage.setItem(
    "chat-list-preferences",
    JSON.stringify({
      state: { groupedByUser: { alice: false }, expandedByUser: { alice: true } },
      version: 0,
    }),
  );
  await store.persist.rehydrate();
  expect(store.getState().historyCollapsedByUser).toEqual({});
  expect(store.getState().groupedByUser.alice).toBe(false);
  expect(store.getState().expandedByUser.alice).toBe(true);
});
