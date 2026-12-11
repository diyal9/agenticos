import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ChatScope } from "@/stores/chat-scope";
import { MainChatContext, useMainChat, useMinimalComposer } from "./main-chat-context";
import {
  useCompactChatPresentation,
  useInChatScope,
  useStandardChatPresentation,
} from "@/stores/chat-scope-context";

function Probe({ name }: { name: string }) {
  const main = useMainChat();
  const minimal = useMinimalComposer();
  const scoped = useInChatScope();
  const compact = useCompactChatPresentation();
  const standard = useStandardChatPresentation();
  return <output aria-label={name}>{[main, minimal, scoped, compact, standard].join(" ")}</output>;
}

it("selects the main composer only inside the page and outside embedded chat scopes", () => {
  render(
    <>
      <Probe name="other page" />
      <MainChatContext.Provider value={true}>
        <Probe name="main chat" />
        <ChatScope agentId={null}>
          <Probe name="embedded chat" />
        </ChatScope>
      </MainChatContext.Provider>
    </>,
  );
  expect(screen.getByLabelText("other page")).toHaveTextContent("false false false false false");
  expect(screen.getByLabelText("main chat")).toHaveTextContent("true true false false false");
  expect(screen.getByLabelText("embedded chat")).toHaveTextContent("false false true true false");
});

it("gives a standard scoped task the main composer layout without main-chat authority", () => {
  render(
    <MainChatContext.Provider value={true}>
      <ChatScope agentId="task-agent" presentation="standard">
        <Probe name="task discussion" />
      </ChatScope>
    </MainChatContext.Provider>,
  );
  expect(screen.getByLabelText("task discussion")).toHaveTextContent("false true true false true");
});
