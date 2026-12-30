import { isValidElement } from 'react';
import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';

import { SortableTableHead } from './sortable-table';
import type { SortableTableHeadProps } from './sortable-table';

function joinClasses(...classes: Array<string | undefined>) {
  return classes.filter(Boolean).join(' ');
}

export function Table({ className, ...props }: HTMLAttributes<HTMLTableElement>) {
  return <table className={joinClasses('ui-table', className)} {...props} />;
}

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={joinClasses('ui-table__header', className)} {...props} />;
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={joinClasses('ui-table__body', className)} {...props} />;
}

export function TableFooter({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tfoot className={joinClasses('ui-table__footer', className)} {...props} />;
}

export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={joinClasses('ui-table__row', className)} {...props} />;
}

/** Column headers report the sort state of the control they contain. */
function sortStateOf(children: ReactNode): 'ascending' | 'descending' | undefined {
  if (!isValidElement<SortableTableHeadProps>(children) || children.type !== SortableTableHead) return undefined;
  const { column, direction, sortColumn } = children.props;
  if (sortColumn !== column) return undefined;
  return direction === 'asc' ? 'ascending' : 'descending';
}

export function TableHead({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th aria-sort={sortStateOf(props.children)} className={joinClasses('ui-table__head', className)} scope={props.scope ?? 'col'} {...props} />;
}

export function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={joinClasses('ui-table__cell', className)} {...props} />;
}

export function TableCaption({ className, ...props }: HTMLAttributes<HTMLTableCaptionElement>) {
  return <caption className={joinClasses('ui-table__caption', className)} {...props} />;
}
