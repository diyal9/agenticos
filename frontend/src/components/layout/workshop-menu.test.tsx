import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import { WorkshopMenu } from "./workshop-menu";

vi.unmock("next-intl");

const messages = {
  nav: { workshop: "炼丹炉", creativeWorkshop: "创意工坊", workshopProjects: "作品" },
};

it.each([false, true])("toggles both workshop links with collapsed=%s", (collapsed) => {
  const onNavigate = vi.fn();
  render(
    <NextIntlClientProvider locale="zh" messages={messages}>
      <WorkshopMenu collapsed={collapsed} onNavigate={onNavigate} />
    </NextIntlClientProvider>,
  );

  const toggle = screen.getByRole("button", { name: "炼丹炉" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("link", { name: "创意工坊" })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  for (const [name, href] of [
    ["创意工坊", "https://create.forevernine.net/workshop"],
    ["作品", "https://create.forevernine.net/projects"],
  ]) {
    const link = screen.getByRole("link", { name });
    expect(link).toHaveAttribute("href", href);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  expect(onNavigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("link", { name: "创意工坊" }));
  expect(onNavigate).toHaveBeenCalledOnce();
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(toggle);
  expect(screen.queryByRole("link", { name: "作品" })).not.toBeInTheDocument();
});

it("uses one workshop disclosure for its label, blank area and arrow", () => {
  render(
    <NextIntlClientProvider locale="zh" messages={messages}>
      <WorkshopMenu collapsed={false} />
    </NextIntlClientProvider>,
  );
  const toggle = screen.getByRole("button", { name: "炼丹炉" });
  fireEvent.click(screen.getByText("炼丹炉"));
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  const arrow = toggle.querySelector("svg:last-of-type");
  expect(arrow).not.toBeNull();
  fireEvent.click(arrow!);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
});
