import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  PublishedArtifactResult,
  isPublicationOnly,
  parsePublishedArtifact,
  publishedApps,
} from "./artifact";

vi.mock("@/components/artifacts/artifact-thumbnail", () => ({
  ArtifactThumbnail: ({ artifactId, versionId }: { artifactId: string; versionId: string }) => (
    <span data-testid="thumbnail">{`${artifactId}@${versionId}`}</span>
  ),
}));

const artifactView = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-artifacts", () => ({ useArtifactView: artifactView }));

const PUBLISHED = {
  kind: "artifact",
  artifact_id: "a1",
  version_id: "v 3",
  version: 3,
  name: "weekly-report",
  title: "Weekly report",
  url: "https://console.example/apps/a1",
  created: false,
  unchanged: false,
  visibility: "private",
  public: false,
};

describe("parsePublishedArtifact", () => {
  it("reads what the tool returns", () => {
    expect(parsePublishedArtifact(JSON.stringify(PUBLISHED))).toEqual({
      artifactId: "a1",
      versionId: "v 3",
      version: 3,
      title: "Weekly report",
      unchanged: false,
    });
  });

  it("answers null for a refusal, another tool's JSON, and a payload missing its ids", () => {
    expect(parsePublishedArtifact("Reading 'x.html' was refused")).toBeNull();
    expect(parsePublishedArtifact(JSON.stringify({ kind: "generated_image" }))).toBeNull();
    expect(
      parsePublishedArtifact(JSON.stringify({ kind: "artifact", artifact_id: "a1" })),
    ).toBeNull();
    expect(parsePublishedArtifact("null")).toBeNull();
  });

  it("falls back to an empty title rather than the word undefined", () => {
    const { title: _title, ...untitled } = PUBLISHED;
    expect(parsePublishedArtifact(JSON.stringify(untitled))?.title).toBe("");
  });
});

describe("PublishedArtifactResult", () => {
  it("links to the version this run published", () => {
    render(
      <PublishedArtifactResult
        data={{
          artifactId: "a1",
          versionId: "v 3",
          version: 3,
          title: "Weekly report",
          unchanged: false,
        }}
      />,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/apps/a1?version=v%203");
    // A new tab, so the conversation stays where it was.
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("Version 3 · open the page")).toBeInTheDocument();
    // The preview is of that version too, not of whatever the link shows today.
    expect(screen.getByTestId("thumbnail")).toHaveTextContent("a1@v 3");
  });

  it("says when nothing changed and no version was added", () => {
    render(
      <PublishedArtifactResult
        data={{
          artifactId: "a1",
          versionId: "v3",
          version: 3,
          title: "Weekly report",
          unchanged: true,
        }}
      />,
    );
    expect(screen.getByText("Unchanged, still version 3 · open the page")).toBeInTheDocument();
  });
});

describe("the apps a turn published", () => {
  const published = (artifact: string, version: number) => ({
    id: `${artifact}-${version}`,
    name: "publish_artifact",
    args: {},
    status: "completed" as const,
    result: JSON.stringify({
      kind: "artifact",
      artifact_id: artifact,
      version_id: `${artifact}-v${version}`,
      version,
      title: `App ${artifact}`,
    }),
  });

  it("keeps one card per app, at the last version the turn wrote", () => {
    const apps = publishedApps([
      published("a", 1),
      published("b", 1),
      published("a", 2),
      { id: "x", name: "publish_artifact", args: {}, status: "completed", result: "refused" },
      { id: "y", name: "web_search", args: {}, status: "completed", result: "{}" },
      { id: "z", name: "publish_artifact", args: {}, status: "running" },
    ]);

    expect(apps.map((app) => [app.artifactId, app.version])).toEqual([
      ["b", 1],
      ["a", 2],
    ]);
  });
});

it("finds renamed published apps and ignores an external call using the built-in name", () => {
  const common = {
    id: "app",
    args: {},
    status: "completed" as const,
    result: JSON.stringify(PUBLISHED),
  };
  expect(
    publishedApps([{ ...common, name: "ship_report", tool_id: "publish_artifact" }]),
  ).toHaveLength(1);
  expect(
    publishedApps([
      { ...common, name: "publish_artifact", tool_id: null, presentation_kind: "generic" },
    ]),
  ).toEqual([]);
});

it("keeps the publication linked while the owner confirms access to its data", () => {
  const data = parsePublishedArtifact(JSON.stringify({ ...PUBLISHED, consent: "pending" }))!;
  artifactView.mockReturnValue({ data: undefined });
  const { rerender } = render(<PublishedArtifactResult data={data} />);
  const notice = "The data appears once the page's owner confirms it.";
  expect(screen.queryByText(notice)).not.toBeInTheDocument();
  artifactView.mockReturnValue({ data: { version: { consent_state: "pending" } } });
  rerender(<PublishedArtifactResult data={data} />);
  expect(screen.getByText(notice)).toBeVisible();
  expect(artifactView).toHaveBeenCalledWith("a1", "v 3", true);
  artifactView.mockReturnValue({ data: { version: { consent_state: "consented" } } });
  rerender(<PublishedArtifactResult data={data} />);
  expect(screen.queryByText(notice)).not.toBeInTheDocument();
  expect(screen.getByRole("link")).toBeVisible();
});

it("keeps publication activity visible until every tool has finished successfully", () => {
  const publish = {
    id: "publish",
    name: "publish_artifact",
    args: {},
    status: "completed" as const,
    result: JSON.stringify(PUBLISHED),
  };
  expect(isPublicationOnly([publish, { ...publish, id: "read", name: "read_project_file" }])).toBe(
    true,
  );
  expect(isPublicationOnly([publish, { ...publish, status: "running" }])).toBe(false);
  expect(isPublicationOnly([{ ...publish, result: undefined }])).toBe(false);
  expect(isPublicationOnly([{ ...publish, result: "refused" }])).toBe(false);
  expect(isPublicationOnly([{ ...publish, name: "web_search" }])).toBe(false);
});
