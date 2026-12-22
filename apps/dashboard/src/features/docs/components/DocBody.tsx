import { useMemo } from 'react';
import { AppLink } from '@/components/common/AppLink';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { Separator } from '@/components/ui/separator';
import { resolveDocHref, type Block, type Inline } from '@/features/docs/lib/markdown';
import { DocCode } from '@/features/docs/components/DocCode';

const INLINE_CODE = 'mono rounded bg-muted px-1.5 py-0.5 align-baseline text-[0.85em] leading-[inherit] [overflow-wrap:anywhere]';

export function Inlines({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((node, index) => {
        switch (node.k) {
          case 'text':
            return node.text;
          case 'code':
            return (
              <code key={index} className={INLINE_CODE}>
                {node.text}
              </code>
            );
          case 'strong':
            return (
              <strong key={index} className="font-semibold">
                <Inlines nodes={node.children} />
              </strong>
            );
          case 'em':
            return (
              <em key={index}>
                <Inlines nodes={node.children} />
              </em>
            );
          case 'link': {
            const target = resolveDocHref(node.href);
            const className = 'text-primary underline underline-offset-2 hover:no-underline';
            return target.external ? (
              <a key={index} href={target.href} target="_blank" rel="noreferrer" className={className}>
                <Inlines nodes={node.children} />
              </a>
            ) : (
              <AppLink key={index} href={target.href} className={className}>
                <Inlines nodes={node.children} />
              </AppLink>
            );
          }
        }
      })}
    </>
  );
}

const HEADING: Record<number, string> = {
  1: 'mt-0 mb-3 text-2xl font-semibold tracking-tight',
  2: 'mt-9 mb-2 border-t pt-6 text-lg font-semibold',
  3: 'mt-6 mb-1.5 text-[15px] font-semibold',
  4: 'mt-4 mb-1 text-sm font-semibold',
};

export function DocBody({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.t) {
    case 'heading': {
      const Tag = `h${Math.min(block.level, 4)}` as 'h1' | 'h2' | 'h3' | 'h4';
      return (
        <Tag id={block.id} className={`group/h scroll-mt-4 ${HEADING[Math.min(block.level, 4)]}`}>
          <Inlines nodes={block.inline} />
          {block.level > 1 ? (
            <a
              href={`#${block.id}`}
              aria-label={block.text}
              className="ml-2 text-muted-foreground opacity-0 transition-opacity group-hover/h:opacity-100 focus-visible:opacity-100"
            >
              #
            </a>
          ) : null}
        </Tag>
      );
    }
    case 'p':
      return (
        <p className="my-2.5 text-sm leading-relaxed">
          <Inlines nodes={block.inline} />
        </p>
      );
    case 'list': {
      const List = block.ordered ? 'ol' : 'ul';
      return (
        <List className={`my-2.5 space-y-1.5 pl-5 text-sm leading-relaxed ${block.ordered ? 'list-decimal' : 'list-disc'} marker:text-muted-foreground`}>
          {block.items.map((item, index) => (
            <li key={index} className="pl-1">
              <Inlines nodes={item.inline} />
              {item.children.length > 0 ? <DocBody blocks={item.children} /> : null}
            </li>
          ))}
        </List>
      );
    }
    case 'code':
      return <DocCode lang={block.lang} text={block.text} />;
    case 'quote':
      return (
        <blockquote className="my-3 border-l-2 pl-4 text-muted-foreground">
          <DocBody blocks={block.blocks} />
        </blockquote>
      );
    case 'table':
      return <DocTable head={block.head} rows={block.rows} />;
    case 'hr':
      return <Separator className="my-6" />;
  }
}

type DocRow = { id: string; cells: Inline[][] };

/** A pipe table of the page: one column per header cell, in the order the markdown wrote its rows (no sorting). */
function DocTable({ head, rows }: { head: Inline[][]; rows: Inline[][][] }) {
  const columns = useMemo<DataTableColumnDef<DocRow>[]>(
    () =>
      head.map((cell, index) => ({
        id: `c${index}`,
        enableSorting: false,
        enableHiding: false,
        header: () => <Inlines nodes={cell} />,
        cell: ({ row }) => <Inlines nodes={row.original.cells[index] ?? []} />,
        meta: { headClassName: 'h-auto px-3 py-2.5 align-top leading-6', cellClassName: 'h-auto px-3 py-2.5 align-top leading-6 whitespace-normal' },
      })),
    [head]
  );
  const data = useMemo(() => rows.map((cells, index) => ({ id: String(index), cells })), [rows]);
  return (
    <div className="my-3 max-w-full overflow-x-auto rounded-lg border">
      <DataTable columns={columns} data={data} getRowId={(row) => row.id} layout="auto" density="compact" className="text-[13px]" />
    </div>
  );
}
