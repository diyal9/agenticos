import { useId, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { Check, Copy, Maximize2, WrapText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";

import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import type { CodeLanguage, Edit } from "@/lib/workflows/code-editing";

import { CodeEditorInput } from "./code-editor-input";
import { useCodeEditorField, type OfferedArgument } from "./use-code-editor-field";

export interface CodeEditorView {
  start: number;
  end: number;
  top: number;
  left: number;
}

export type CodeEditorProps = {
  viewState?: RefObject<CodeEditorView | null>;
  active?: boolean;
  id: string;
  language: CodeLanguage;
  value: string;
  onChange: (next: string) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  actionCalls?: readonly ReactElement[];
  /** Keep room for the action setup shown above the script. */
  compact?: boolean;
  /** The keys of the bound `args`, offered as a key is typed. */
  argKeys: readonly string[];
};

export function CodeEditorField({
  id,
  language,
  value,
  onChange,
  label,
  placeholder,
  disabled,
  argKeys,
  actionCalls,
  compact = false,
  focused = false,
  onFocus,
  wrapLines,
  onWrapChange,
  area,
  underlay,
  highlighted,
}: CodeEditorProps & {
  wrapLines: boolean;
  onWrapChange: (next: boolean) => void;
  focused?: boolean;
  onFocus?: (opener: HTMLButtonElement) => void;
  area: RefObject<HTMLTextAreaElement | null>;
  underlay: RefObject<HTMLPreElement | null>;
  highlighted: ReactNode;
}) {
  const t = useTranslations("workflows");
  const listId = useId();
  const common = useTranslations("common");
  const [copyFailed, setCopyFailed] = useState(false);
  const clipboard = useCopyToClipboard();
  const editor = useCodeEditorField({ area, argKeys, language, onChange, value });
  const open = editor.offered.length > 0;

  const insertCall = (call: string) => {
    const target = area.current;
    if (!target || !call) return;
    const { selectionStart: start, selectionEnd: end } = target;
    const replacement = call.indexOf("...");
    const cursor = start + (replacement >= 0 ? replacement : call.length);
    target.focus();
    editor.apply({
      text: value.slice(0, start) + call + value.slice(end),
      start: cursor,
      end: cursor + (replacement >= 0 ? 3 : 0),
    });
  };

  return (
    <div
      data-code-editor
      className={cn("min-w-0 space-y-1.5", focused && "flex min-h-0 flex-1 flex-col space-y-2")}
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <code className="text-muted-foreground text-[11px] font-medium">{language}</code>
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            size="icon-sm"
            className="aria-pressed:bg-accent aria-pressed:text-foreground touch:size-11 max-md:size-11"
            variant="ghost"
            aria-label={t("codeWrap")}
            aria-pressed={wrapLines}
            onClick={() => onWrapChange(!wrapLines)}
          >
            <WrapText />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            className="touch:size-11 max-md:size-11"
            variant="ghost"
            aria-label={common(clipboard.copied ? "copied" : "copy")}
            onClick={() => {
              void clipboard.copy(value).then((ok) => setCopyFailed(!ok));
            }}
          >
            {clipboard.copied ? <Check /> : <Copy />}
          </Button>
          {onFocus && (
            <Button
              type="button"
              size="icon-sm"
              className="touch:size-11 max-md:size-11"
              variant="ghost"
              aria-label={t("codeFocus")}
              onClick={(event) => onFocus(event.currentTarget)}
            >
              <Maximize2 />
            </Button>
          )}
        </div>
      </div>
      <CodeEditorInput
        area={area}
        underlay={underlay}
        highlighted={highlighted}
        pair={editor.pair}
        value={value}
        compact={compact}
        focused={focused}
        wrapLines={wrapLines}
        disabled={disabled}
        textareaProps={{
          id,
          placeholder,
          "aria-label": label,
          "aria-controls": open ? listId : undefined,
          "aria-activedescendant": open ? `${listId}-${editor.active}` : undefined,
          onChange: editor.onChange,
          onSelect: disabled ? undefined : editor.onSelect,
          onKeyDown: disabled ? undefined : editor.onKeyDown,
          onBlur: editor.onBlur,
        }}
      />
      {open && (
        <ArgumentSuggestions
          id={listId}
          label={t("codeArgKeys")}
          offered={editor.offered}
          active={editor.active}
          pick={editor.pick}
        />
      )}
      {actionCalls && actionCalls.length > 0 && (
        <NativeSelect
          aria-label={t("pythonInsertCall")}
          value=""
          disabled={disabled}
          onChange={(event) => insertCall(event.target.value)}
        >
          <option value="">{t("pythonInsertCall")}</option>
          {actionCalls}
        </NativeSelect>
      )}
      <div className="text-muted-foreground flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] leading-relaxed">
        <p>{t("codeKeysHint")}</p>
        <span className="shrink-0 tabular-nums">
          {t("codeLines", { count: value.split("\n").length })}
        </span>
      </div>
      {copyFailed && (
        <p role="status" className="text-destructive text-xs">
          {common("copyFailed")}
        </p>
      )}
    </div>
  );
}

function ArgumentSuggestions({
  id,
  label,
  offered,
  active,
  pick,
}: {
  id: string;
  label: string;
  offered: readonly OfferedArgument[];
  active: number;
  pick: (edit: Edit) => void;
}) {
  return (
    <ul
      id={id}
      role="listbox"
      aria-label={label}
      className="border-border bg-popover flex flex-wrap gap-1 rounded-md border p-1"
    >
      {offered.map(({ key, edit }, index) => (
        <li
          key={key}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === active}
          className={cn(
            "cursor-pointer rounded px-2 py-0.5 font-mono text-xs",
            index === active ? "bg-accent text-accent-foreground" : "text-muted-foreground",
          )}
          // Before the textarea blurs, so the caret the key completes at is kept.
          onMouseDown={(event) => {
            event.preventDefault();
            pick(edit);
          }}
        >
          {key}
        </li>
      ))}
    </ul>
  );
}
