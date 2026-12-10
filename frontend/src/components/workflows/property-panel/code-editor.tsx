"use client";

import { common, createLowlight } from "lowlight";
import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { toReact } from "@/components/files/code-highlight";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui";
import { prefersTouch } from "@/lib/touch";

import { CodeEditorField, type CodeEditorProps } from "./code-editor-field";

// The set the chat's fenced blocks use, so the colours are the same `hljs-*`
// classes; Python and JavaScript, the two a code step has, are in it.
const lowlight = createLowlight(common);

export function CodeEditor(props: CodeEditorProps) {
  const [focused, setFocused] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const t = useTranslations("workflows");
  return (
    <>
      <div hidden={focused}>
        <CodeSurface
          {...props}
          wrapLines={wrapLines}
          onWrapChange={setWrapLines}
          onFocus={(target) => {
            opener.current = target;
            setFocused(true);
          }}
        />
      </div>
      <Dialog open={focused} onOpenChange={setFocused}>
        <DialogContent
          ref={dialog}
          data-code-focus-dialog
          mobilePresentation="center"
          className="flex h-[min(85dvh,56rem)] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-3 p-4"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
          onOpenAutoFocus={(event) => {
            if (prefersTouch()) return;
            event.preventDefault();
            dialog.current?.querySelector("textarea")?.focus();
          }}
        >
          <DialogHeader className="shrink-0 pr-8">
            <DialogTitle className="text-sm">{props.label}</DialogTitle>
            <DialogDescription className="sr-only">{t("codeFocus")}</DialogDescription>
          </DialogHeader>
          <CodeSurface
            {...props}
            id={`${props.id}-focus`}
            focused
            wrapLines={wrapLines}
            onWrapChange={setWrapLines}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function CodeSurface(
  props: CodeEditorProps & {
    focused?: boolean;
    onFocus?: (opener: HTMLButtonElement) => void;
    wrapLines: boolean;
    onWrapChange: (next: boolean) => void;
  },
) {
  const area = useRef<HTMLTextAreaElement>(null);
  const underlay = useRef<HTMLPreElement>(null);
  const { language } = props;
  // Textarea selection offsets count each line break as a single character.
  const value = props.value.replace(/\r\n?/g, "\n");
  const highlighted = useMemo(
    () => toReact(lowlight.highlight(language, `${value}\n`).children),
    [language, value],
  );
  return (
    <CodeEditorField
      {...props}
      value={value}
      area={area}
      underlay={underlay}
      highlighted={highlighted}
    />
  );
}
