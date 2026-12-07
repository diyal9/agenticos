import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { WorkflowRunLoading, WORKFLOW_RUN_PANELS } from "./workflow-run-loading";

it("reserves the business steps and graph layout while the run loads", () => {
  const { container } = render(<WorkflowRunLoading />);
  expect(container.firstChild).toHaveAttribute("aria-busy", "true");
  expect(container.querySelectorAll("dt")).toHaveLength(0);
  expect(WORKFLOW_RUN_PANELS).toContain("lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
  expect(screen.getByRole("status")).toBeInTheDocument();
});
