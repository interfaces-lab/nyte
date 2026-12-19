import { create, props } from "@stylexjs/stylex";
import type { ColumnSizingState } from "@tanstack/react-table";
import { createContext, Fragment, use } from "react";
import type {
  ComponentProps,
  MouseEvent as ReactMouseEvent,
  ReactElement,
  TouchEvent as ReactTouchEvent,
} from "react";

import { mergeStyleProps } from "./style.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { media, radius, space, table } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role, strokeWidth, type } from "./styles/vars.stylex.ts";

export {
  columnResizingFeature,
  columnSizingFeature,
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";

export type { ColumnSizingState } from "@tanstack/react-table";

const CALC_SIZE = "@supports (width: calc-size(auto, size))";

const W = strokeWidth.hairline;

const styles = create({
  container: {
    width: "fit-content",
    maxWidth: "100%",
    overflowX: "auto",
    overflowY: "hidden",
    overscrollBehaviorX: "contain",
    borderRadius: radius.control,
  },
  containerFull: {
    width: "100%",
  },
  table: {
    width: "100%",
    borderCollapse: "separate",
    borderSpacing: 0,
    fontVariantNumeric: "tabular-nums",
  },
  fixed: (width: number) => ({ width, tableLayout: "fixed" }),
  rowInteractive: {
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
      ":focus-within": role.fillTertiary,
    },
    transitionProperty: "background-color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  rowSelected: {
    backgroundColor: role.fillSecondary,
  },
  rule: {
    "--_table-rule": {
      default: W,
      ":is(tbody > tr:last-child > *)": "0px",
      ":is(tr[data-selected] > *, tr:has(+ tr[data-selected]) > *, tr[data-interactive]:focus-within > *, tr:has(+ tr[data-interactive]:focus-within) > *)":
        "0px",
      ":is(tr[data-interactive]:hover > *, tr:has(+ tr[data-interactive]:hover) > *)": {
        default: null,
        [media.hover]: "0px",
      },
    },
    boxShadow: `inset 0 calc(-1 * var(--_table-rule)) 0 ${role.strokeQuaternary}`,
    borderImage: {
      default: null,
      [media.forcedColors]:
        "linear-gradient(CanvasText, CanvasText) 0 0 1 0 / 0 0 var(--_table-rule) 0 / 0 stretch",
    },
  },
  cell: {
    boxSizing: "border-box",
    position: "relative",
    paddingBlock: `calc((${table.rowHeight} - ${type.leadingBase}) / 2)`,
    paddingInlineStart: space.s2_5,
    paddingInlineEnd: space.s2_5,
    textAlign: "start",
    verticalAlign: "top",
  },
  cellFlush: {
    paddingInlineStart: { default: space.s2_5, ":first-child": 0 },
    paddingInlineEnd: { default: space.s2_5, ":last-child": 0 },
  },
  cellSecondary: {
    color: role.contentSecondary,
  },
  head: {
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
  },
  footerCell: {
    fontWeight: type.weightMedium,
  },
  filled: {
    backgroundColor: role.bgMutedTranslucent,
  },
  center: { textAlign: "center" },
  end: { textAlign: "end" },
  width: (width: number) => ({ width }),
  content: {
    minWidth: {
      default: null,
      [CALC_SIZE]: `calc-size(max-content, min(size, ${table.wrapWidth}))`,
    },
    overflowWrap: { default: "break-word", [CALC_SIZE]: "anywhere" },
  },
  fixedContent: { minWidth: 0, overflowWrap: "anywhere" },
  measure: {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineStart: 0,
    width: "max-content",
    minWidth: 0,
    maxWidth: "none",
    visibility: "hidden",
    pointerEvents: "none",
  },
  resizer: {
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: { default: `calc(${space.s1} * -1)`, ":is(:last-child > * > *)": 0 },
    zIndex: 1,
    width: space.s2,
    cursor: "col-resize",
    touchAction: "none",
    userSelect: "none",
    "--_table-resizer-line": { default: null, ":hover": { [media.hover]: role.strokeSecondary } },
    "::after": {
      content: '""',
      position: "absolute",
      insetBlock: 0,
      insetInline: 0,
      width: `calc(${space.px} * 2)`,
      marginInline: "auto",
      backgroundColor: "var(--_table-resizer-line, transparent)",
    },
  },
  resizing: { "--_table-resizer-line": role.strokeAccent },
});

const measureClass = props(styles.measure).className ?? "";

const Layout = createContext<"auto" | "fixed">("auto");

/**
 * How a {@linkcode Table} sets itself apart from what surrounds it.
 *
 * - `"framed"` draws a ring around the table and fills its header and footer, for a table that
 *   sits among other content, such as prose in a message.
 * - `"plain"` draws only the rules between rows, and its outer columns line up with the text
 *   around it, for a table that is the whole body of its section or sits inside a card.
 */
export type TableVariant = "framed" | "plain";

const Variant = createContext<TableVariant>("framed");

const Section = createContext<"body" | "footer">("body");

type Align = "start" | "center" | "end";

/** How a {@linkcode Table} sizes and frames itself. Other props go to its `table` element. */
export type TableProps = Omit<ComponentProps<"table">, "className" | "style" | "width"> & {
  /** Fixes the table at this many pixels wide, with each column at its `TableHead` width. */
  readonly width?: number | undefined;
  /** Stretches the table to the width of its container. */
  readonly fullWidth?: boolean;
  /**
   * Whether the table draws its own frame. See {@linkcode TableVariant}.
   *
   * @default "framed"
   */
  readonly variant?: TableVariant;
};

/** A table that keeps each column at a readable width and scrolls sideways when they don't fit. */
export function Table({
  width,
  fullWidth = false,
  variant = "framed",
  ...rest
}: TableProps): ReactElement {
  return (
    <div
      data-slot="table-container"
      data-nyte-scrollport
      {...props(
        styles.container,
        fullWidth && styles.containerFull,
        variant === "framed" && hairline.ring,
      )}
    >
      <Variant value={variant}>
        <Layout value={width === undefined ? "auto" : "fixed"}>
          <table
            data-slot="table"
            {...rest}
            {...props(text.base, styles.table, width !== undefined && styles.fixed(width))}
          />
        </Layout>
      </Variant>
    </div>
  );
}

/** The header rows of a {@linkcode Table}. */
export function TableHeader(rest: ComponentProps<"thead">): ReactElement {
  return <thead data-slot="table-header" {...rest} />;
}

/** The rows of data in a {@linkcode Table}. */
export function TableBody(rest: ComponentProps<"tbody">): ReactElement {
  return (
    <Section value="body">
      <tbody data-slot="table-body" {...rest} />
    </Section>
  );
}

/** Rows after the data, such as totals, set apart by a rule above. */
export function TableFooter(rest: ComponentProps<"tfoot">): ReactElement {
  return (
    <Section value="footer">
      <tfoot data-slot="table-footer" {...rest} />
    </Section>
  );
}

/** How a {@linkcode TableRow} shows hover, focus and selection. */
export type TableRowProps = ComponentProps<"tr"> & {
  /** Fills the row on hover and focus, for a row that holds a button or link. */
  readonly interactive?: boolean;
  /** Fills the row to show that it's selected. It changes only the look. */
  readonly selected?: boolean;
};

/** One row of a {@linkcode Table}. */
export function TableRow({
  interactive = false,
  selected = false,
  className,
  style,
  ...rest
}: TableRowProps): ReactElement {
  return (
    <tr
      data-slot="table-row"
      data-interactive={interactive ? "" : undefined}
      data-selected={selected ? "" : undefined}
      {...mergeStyleProps(
        props(interactive && styles.rowInteractive, selected && styles.rowSelected),
        className,
        style,
      )}
      {...rest}
    />
  );
}

/** How a {@linkcode TableHead} aligns its content and how wide its column is. */
export type TableHeadProps = Omit<
  ComponentProps<"th">,
  "align" | "className" | "style" | "width"
> & {
  /** Where the heading sits in its column. Defaults to `start`. */
  readonly align?: Align;
  /** The column's width in pixels when the table is fixed. */
  readonly width?: number | undefined;
};

/** A column heading. Put a {@linkcode TableResizer} inside it to make the column resizable. */
export function TableHead({
  align = "start",
  width,
  children,
  ...rest
}: TableHeadProps): ReactElement {
  const fixed = use(Layout) === "fixed";
  const framed = use(Variant) === "framed";

  return (
    <th
      data-slot="table-head"
      {...rest}
      {...props(
        styles.cell,
        !framed && styles.cellFlush,
        styles.rule,
        styles.head,
        framed && styles.filled,
        alignment(align),
        fixed && width !== undefined && styles.width(width),
      )}
    >
      <div data-slot="table-content" {...props(fixed ? styles.fixedContent : styles.content)}>
        {children}
      </div>
    </th>
  );
}

/** Whether a {@linkcode TableCell} uses primary or secondary text. */
export type TableCellTone = "primary" | "secondary";

/** How a {@linkcode TableCell} aligns and colours its content. */
export type TableCellProps = Omit<ComponentProps<"td">, "align" | "className" | "style"> & {
  /** Where the content sits in its column. Use `end` for numbers. Defaults to `start`. */
  readonly align?: Align;
  /** The colour of the cell's text. Defaults to `primary`. */
  readonly tone?: TableCellTone;
};

/** One cell of data. In a {@linkcode TableFooter} it takes the footer's rule and weight. */
export function TableCell({
  align = "start",
  tone = "primary",
  children,
  ...rest
}: TableCellProps): ReactElement {
  const fixed = use(Layout) === "fixed";
  const framed = use(Variant) === "framed";
  const inFooter = use(Section) === "footer";

  return (
    <td
      data-slot="table-cell"
      {...rest}
      {...props(
        styles.cell,
        !framed && styles.cellFlush,
        inFooter ? [hairline.blockStart, styles.footerCell, framed && styles.filled] : styles.rule,
        tone === "secondary" && styles.cellSecondary,
        alignment(align),
      )}
    >
      <div data-slot="table-content" {...props(fixed ? styles.fixedContent : styles.content)}>
        {children}
      </div>
    </td>
  );
}

function alignment(align: Align) {
  return align === "center" ? styles.center : align === "end" && styles.end;
}

/** The path a {@linkcode TablePath} shows. */
export interface TablePathProps {
  /** The path as the user knows it, such as `packages/ui/src/table.tsx`. */
  readonly path: string;
}

/**
 * A file path in a {@linkcode TableCell} that wraps after a slash, so a narrow column breaks it
 * between names instead of inside one. Copying the cell still copies the path unchanged.
 */
export function TablePath({ path }: TablePathProps): ReactElement {
  const names = path.split(/(?<=[/\\])/);

  return (
    <>
      {names.map((name, index) => {
        const at = names.slice(0, index).join("").length;

        return (
          <Fragment key={at}>
            {at > 0 && <wbr />}
            {name}
          </Fragment>
        );
      })}
    </>
  );
}

/** The slice of a TanStack header with `columnSizingFeature` and `columnResizingFeature` that a resizer drives. */
export interface ResizableHeader {
  readonly column: { readonly id: string; getIsResizing(): boolean };
  readonly headerGroup: {
    readonly headers: readonly { readonly column: { readonly id: string } }[];
  } | null;
  getResizeHandler(): (event: ReactMouseEvent | ReactTouchEvent) => void;
  getContext(): {
    readonly table: {
      setColumnSizing(updater: (sizing: ColumnSizingState) => ColumnSizingState): void;
    };
  };
}

/**
 * The edge of a header cell. Dragging resizes its column and double-clicking fits the column to
 * its content without wrapping. Either one first pins every column at its rendered width, so a
 * table that sized itself from its content holds still while one column changes.
 */
export function TableResizer({ header }: { readonly header: ResizableHeader }): ReactElement {
  const start = (event: ReactMouseEvent<HTMLElement> | ReactTouchEvent<HTMLElement>): void => {
    pin(header, event.currentTarget);
    header.getResizeHandler()(event);
  };

  return (
    <div
      aria-hidden="true"
      data-slot="table-resizer"
      {...props(styles.resizer, header.column.getIsResizing() && styles.resizing)}
      onMouseDown={(event) => {
        event.preventDefault();
        start(event);
      }}
      onTouchStart={start}
      onDoubleClick={(event) => fit(header, event.currentTarget)}
    />
  );
}

function pin(header: ResizableHeader, handle: HTMLElement): void {
  const cells = [...(handle.closest("tr")?.cells ?? [])];

  const sizes = (header.headerGroup?.headers ?? []).map((leaf, index) => [
    leaf.column.id,
    cells[index]?.getBoundingClientRect().width ?? 0,
  ]);

  header
    .getContext()
    .table.setColumnSizing((sizing) => ({ ...Object.fromEntries(sizes), ...sizing }));
}

function fit(header: ResizableHeader, handle: HTMLElement): void {
  const head = handle.closest("th");
  const rows = head?.closest("table")?.rows;

  if (head === null || rows === undefined) return;
  const cells = [...rows].flatMap((row) => row.cells[head.cellIndex] ?? []);
  const width = Math.ceil(Math.max(...cells.map(naturalWidth)));

  pin(header, handle);
  header.getContext().table.setColumnSizing((sizing) => ({ ...sizing, [header.column.id]: width }));
}

function naturalWidth(cell: HTMLTableCellElement): number {
  const content = cell.querySelector<HTMLElement>(':scope > [data-slot="table-content"]');

  if (content === null) return cell.getBoundingClientRect().width;
  const clone = content.cloneNode(true);

  if (!(clone instanceof HTMLElement)) return cell.getBoundingClientRect().width;
  clone.className = measureClass;
  cell.append(clone);

  const width =
    clone.getBoundingClientRect().width +
    cell.getBoundingClientRect().width -
    content.getBoundingClientRect().width;

  clone.remove();

  return width;
}
