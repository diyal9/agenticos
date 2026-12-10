import {
  useRef,
  type ComponentProps,
  type ReactNode,
  type RefCallback,
  type RefObject,
  type UIEvent,
} from "react";

import { cn } from "@/lib/utils";

// Match the console's 16px phone textarea on every layer.
const FONT = "p-3 font-mono text-[16px] leading-5 tabular-nums min-[768px]:text-[13px]";

type CodeEditorInputProps = {
  area: RefObject<HTMLTextAreaElement | null>;
  underlay: RefObject<HTMLPreElement | null>;
  highlighted: ReactNode;
  pair: readonly [number, number] | null;
  value: string;
  compact: boolean;
  wrapLines?: boolean;
  focused?: boolean;
  disabled?: boolean;
  textareaProps: Pick<
    ComponentProps<"textarea">,
    | "id"
    | "aria-label"
    | "aria-controls"
    | "aria-activedescendant"
    | "placeholder"
    | "onBlur"
    | "onChange"
    | "onKeyDown"
    | "onSelect"
  >;
};

/** Keep the real textarea, syntax highlighting, and matching brackets in register. */
export function CodeEditorInput({
  area,
  underlay,
  highlighted,
  pair,
  value,
  compact,
  wrapLines = false,
  focused = false,
  disabled,
  textareaProps,
}: CodeEditorInputProps) {
  const marks = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const lineCount = value.split("\n").length;
  const rows = Math.min(compact ? 14 : 28, Math.max(compact ? 6 : 8, lineCount + 1));
  const shared = cn(FONT, wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre");
  const layer = "pointer-events-none absolute inset-0 m-0 overflow-hidden";

  const sync = (event: UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = event.currentTarget;
    if (gutter.current) gutter.current.scrollTop = scrollTop;
    for (const pane of [underlay.current, marks.current]) {
      if (pane !== null) {
        pane.scrollTop = scrollTop;
        pane.scrollLeft = scrollLeft;
      }
    }
  };

  const attachMarks: RefCallback<HTMLPreElement> = (pane) => {
    marks.current = pane;
    // A match can appear after the textarea is already scrolled.
    if (pane !== null && area.current !== null) {
      pane.scrollTop = area.current.scrollTop;
      pane.scrollLeft = area.current.scrollLeft;
    }
  };

  return (
    <div
      data-code-input
      className={cn(
        "border-input bg-background focus-within:ring-ring/40 relative overflow-hidden rounded-md border focus-within:ring-2",
        focused && "min-h-0 flex-1",
        disabled && "opacity-60",
      )}
      style={focused ? undefined : { height: `calc(${rows} * 1.25rem + 1.5rem)` }}
    >
      {!wrapLines && (
        <pre
          ref={gutter}
          aria-hidden
          data-code-lines
          className="text-muted-foreground bg-muted/35 pointer-events-none absolute inset-y-0 left-0 m-0 w-10 overflow-hidden border-r px-2 py-3 text-right font-mono text-[16px] leading-5 tabular-nums select-none min-[768px]:text-[13px]"
        >
          {Array.from({ length: lineCount }, (_, index) => index + 1).join("\n")}
        </pre>
      )}
      <div className={cn("absolute inset-y-0 right-0 left-0", !wrapLines && "left-10")}>
        <pre ref={underlay} aria-hidden className={cn(shared, layer, "hljs")}>
          {highlighted}
        </pre>
        {pair !== null && (
          <BracketMarks
            attach={attachMarks}
            value={value}
            pair={pair}
            className={cn(shared, layer, "text-transparent")}
          />
        )}
        <textarea
          {...textareaProps}
          ref={area}
          value={value}
          wrap={wrapLines ? "soft" : "off"}
          aria-autocomplete="list"
          // Read-only rather than disabled, so a reader can still select and copy the script.
          readOnly={disabled}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onScroll={sync}
          className={cn(
            shared,
            "caret-foreground text-foreground/0 placeholder:text-muted-foreground absolute inset-0 h-full w-full resize-none overflow-auto bg-transparent outline-none",
          )}
        />
      </div>
    </div>
  );
}

/** Draw just the bracket outlines over the syntax highlighting. */
function BracketMarks({
  attach,
  value,
  pair: [left, right],
  className,
}: {
  attach: RefCallback<HTMLPreElement>;
  value: string;
  pair: readonly [number, number];
  className: string;
}) {
  const mark = "ring-foreground/40 rounded-[2px] bg-transparent text-transparent ring-1";
  return (
    <pre ref={attach} aria-hidden data-testid="bracket-match" className={className}>
      {value.slice(0, left)}
      <mark className={mark}>{value[left]}</mark>
      {value.slice(left + 1, right)}
      <mark className={mark}>{value[right]}</mark>
      {`${value.slice(right + 1)}\n`}
    </pre>
  );
}
