import classNames from 'classnames';
import debounce from 'lodash/debounce';
import { ChangeEvent, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Select, { MultiValue, OptionProps, ValueContainerProps, components } from 'react-select';
import AsyncSelect from 'react-select/async';
import Pagination from '../utils/Pagination';
import { updateSelectedRowCache } from './tableSelection';
import {
  ColumnDef,
  ColumnFiltersState,
  PaginationState,
  RowData,
  Row,
  SortingState,
  flexRender,
  createSortedRowModel,
  useTable,
  tableFeatures,
  rowSortingFeature,
  rowSelectionFeature,
  columnFilteringFeature,
  rowPaginationFeature,
  RowSelectionState, OnChangeFn,
} from '@tanstack/react-table';
import { QueryKey, useQuery, useQueryClient } from '@tanstack/react-query';

import { I18nContext } from '../../contexts';
import { Spinner } from '../utils';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, ChevronUp, Ellipsis, RefreshCcw, Search, X } from 'lucide-react';
import { Checkbox } from './Checkbox';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TFeatures, TData, TValue> extends DynamicTableColumnMeta { }
}

// Jeu de features statique, partagé par toutes les instances de DynamicTable
// (indépendant de T) : tri, sélection de lignes, filtres colonne et pagination
// (ces deux derniers pour exposer les slices d'état `columnFilters`/`pagination`
// même si le fetch/tri/pagination restent "manual").
export const dynamicTableFeatures = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  columnFilteringFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
});
export type DynamicTableFeatures = typeof dynamicTableFeatures;

type DynamicTableColumnMeta = {
  className?: string;
  /** Already-translated label used to draw the column header. */
  title?: string;
  /** Relative width (in `fr` units) of the column in the CSS grid. Default: 1. */
  size?: number;
  hidden?: boolean;
  style?: { [x: string]: string };
};

type FilterOption = {
  label: string;
  value: string;
};

export type FilterDef =
  | {
    id: string;
    type: 'multiselect';
    labelKey: string;
    labelKeyAll: string;
    options?: FilterOption[];
    isLoading?: boolean;
    countKey?: string;
    /**
     * Async option loader. When provided, the filter renders an AsyncSelect that
     * fetches options server-side (non-blocking) instead of relying on the static
     * `options` list. Labels of already-selected values are resolved from an
     * internal cache populated by loads, selections, and `seedFilterLabels`.
     */
    loadOptions?: (input: string, callback: (options: FilterOption[]) => void) => void;
  }
  | {
    id: string;
    type: 'text';
    placeholder?: string;
    debounceMs?: number;
  }
  | {
    id: string;
    type: 'boolean';
    onLabel: string;
    offLabel: string;
    /** 'toggle' renders a two-button group (default), 'checkbox' renders a form-switch */
    style?: 'toggle' | 'checkbox';
  };

export type FetchResult<T> = {
  items: T[];
  total: number;
  totalFiltered?: number;
  totalSelectable?: number;
  filterCounts?: Record<string, Array<{ key: string; total: number }>>;
};

export type FetchData<T> = (params: {
  limit: number;
  offset: number;
  filters: ColumnFiltersState;
  sorting: SortingState;
}) => Promise<FetchResult<T>>;

export type BulkActionContext = {
  refetch: () => void;
  resetFilters: () => void;
};

export type BulkAction<T> = {
  label: string;
  /** Disable when the action only opens a preparation or confirmation flow. */
  resetSelectionOnSuccess?: boolean;
  onClick: (rows: T[], selectAll: boolean, ctx: BulkActionContext) => Promise<void>;
};

type ExtraSelectProps = {
  labelKey: string;
  labelKeyAll: string;
  getCount: (value: string) => number | undefined;
};

const SummaryValueContainer = (
  props: ValueContainerProps<FilterOption, true> & { selectProps: ExtraSelectProps }
) => {
  const { translate } = useContext(I18nContext);
  const { getValue, hasValue, selectProps, children } = props;
  const nbValues = getValue().length;
  const noun = translate({ key: selectProps.labelKey, plural: nbValues > 1 });

  // children = [selected chips array, input]. We hide chips, keep the input for search.
  const input = Array.isArray(children) ? children[1] : children;

  const summary = !hasValue || nbValues === 0
    ? translate(selectProps.labelKeyAll)
    : translate({
      key: 'table.filter.summary.label',
      plural: nbValues > 1,
      replacements: [`${nbValues} ${noun.toLowerCase()}`],
    });

  const isTyping = !!(selectProps as any).inputValue;

  const clearAll = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (selectProps as any).onChange([], { action: 'clear' });
  };

  return (
    <components.ValueContainer {...props}>
      {!isTyping && (
        <span
          className="text-truncate"
          style={{ position: 'absolute', left: 8, right: nbValues > 0 ? 28 : 8, pointerEvents: 'none' }}
        >
          {summary}
        </span>
      )}
      {nbValues > 0 && !isTyping && (
        <button
          type="button"
          className="btn-remove-option"
          style={{ position: 'absolute', right: 8, fontSize: '0.65em', zIndex: 1 }}
          onMouseDown={clearAll}
          aria-label="Clear selection"
        >
          <X />
        </button>
      )}
      {input}
    </components.ValueContainer>
  );
};

const CustomOption = (
  props: OptionProps<FilterOption, true> & { selectProps: ExtraSelectProps }
) => {
  const { data, selectProps } = props;
  const total = selectProps.getCount(data.value);

  return (
    <components.Option {...props}>
      <div className="d-flex justify-content-between align-items-center gap-2 w-100">
        <span>{data.label}</span>
        {!!total && <span className="number-indicator">{total}</span>}
      </div>
    </components.Option>
  );
};

const menuStyle = {
  MenuPortal: (base: object) => ({ ...base, zIndex: 9999 }),
  menu: (base: object) => ({ ...base, width: 'max-content', minWidth: '100%', zIndex: 100 }),
  menuList: (base: object) => ({ ...base, whiteSpace: 'nowrap' as const }),
  control: (base: object) => ({ ...base, width: '275px', flexWrap: 'nowrap' as const }),
  valueContainer: (base: object) => ({ ...base, flexWrap: 'nowrap' as const, overflow: 'hidden' }),
};

export type DynamicTableColumnCtx = {
  setColumnFilters: React.Dispatch<React.SetStateAction<ColumnFiltersState>>;
  selectAll: boolean;
  /**
   * Seed the label cache of an async multiselect filter so that a value set from
   * a column cell (e.g. clicking an API name) shows its label rather than its id.
   */
  seedFilterLabels: (filterId: string, options: FilterOption[]) => void;
};

export type DynamicTableProps<T extends RowData> = {
  queryKey: QueryKey;
  columns: ColumnDef<DynamicTableFeatures, T, any>[] | ((ctx: DynamicTableColumnCtx) => ColumnDef<DynamicTableFeatures, T, any>[]);
  fetchData: FetchData<T>;
  filters?: FilterDef[];
  defaultFilters?: ColumnFiltersState;
  defaultSorting?: SortingState;
  /** Adds a leading selection column when true or a row predicate is provided. */
  enableRowSelection?: boolean | ((row: Row<DynamicTableFeatures, T>) => boolean);
  /** Accessible label for a row checkbox; defaults to a translated label using getRowAriaLabel or the row id. */
  getRowSelectionAriaLabel?: (row: T) => string;
  /** Hide rather than disable checkboxes for rows that cannot be selected. */
  hideUnselectableCheckboxes?: boolean;
  bulkActions?: BulkAction<T>[];
  pageSize?: number;
  persistFiltersInUrl?: boolean;
  toolbar?: ReactNode;
  getRowAriaLabel?: (row: T) => string;
  highlightedRowId?: string;
  /** Extra CSS class added to the `<div>` wrapping the rows (`.dynamic-table__data` is always applied). */
  dataClassName?: string;
  /** Translation key for the item noun, with plural support and `.found`, `.selected`
   * and `.displayed` variants for filtered and selected counter summaries. */
  countLabelKey?: string;
  tableClassName?: string;
  /** Cells of a closing total row, by column id. The caller computes it over all
   * its data, so it stays the same on every page. */
  totalRow?: Partial<Record<string, ReactNode>>;
  /** Shown instead of the rows and the pagination when the query returns no row at all. */
  emptyState?: ReactNode;
  rowSelection?: RowSelectionState;
  setRowSelection?: OnChangeFn<RowSelectionState>;
  /** Restore off-page row data alongside a controlled selection on remount. */
  initialSelectedRows?: T[];
  onSelectionChange?: (selected: T[]) => void;
  isRowSelectable?: (row: T, selectedRows: T[]) => boolean;
  ariaLabel?: string;
} & (
    | {
      /** Bulk actions include selected rows from other pages. */
      persistSelectionAcrossPages: true;
      getRowId: (row: T) => string;
    }
    | {
      persistSelectionAcrossPages?: false;
      getRowId?: (row: T) => string;
    }
  );

export function DynamicTable<T extends RowData>({
  queryKey,
  columns,
  fetchData,
  filters = [],
  defaultFilters = [],
  defaultSorting = [],
  enableRowSelection,
  getRowSelectionAriaLabel,
  hideUnselectableCheckboxes = false,
  bulkActions = [],
  persistFiltersInUrl = true,
  pageSize: initialPageSize = 25,
  toolbar = null,
  getRowId,
  getRowAriaLabel,
  highlightedRowId,
  ariaLabel,
  dataClassName,
  countLabelKey,
  tableClassName,
  totalRow,
  emptyState,
  onSelectionChange,
  rowSelection: controlledRowSelection,
  setRowSelection: controlledSetRowSelection,
  initialSelectedRows = [],
  isRowSelectable,
  persistSelectionAcrossPages = false,
}: DynamicTableProps<T>) {
  const { translate, language } = useContext(I18nContext);
  const queryClient = useQueryClient();

  const [searchParams] = useSearchParams();
  const initialFilters = useMemo(() => {
    if (!persistFiltersInUrl) return defaultFilters;
    const f = searchParams.get('filter');
    return f ? JSON.parse(decodeURIComponent(f)) : defaultFilters;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(initialFilters);
  const [sorting, setSorting] = useState<SortingState>(defaultSorting);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const pageSizeRef = useRef<HTMLInputElement>(null);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });
  const [page, setPage] = useState(0);
  const [selectAll, setSelectAll] = useState(false);

  // Sélection interne utilisée quand le parent ne contrôle pas `rowSelection`.
  // Permet à isRowSelectable/bulkActions de fonctionner "out of the box"
  // sans que l'appelant ait à gérer l'état lui-même.
  const [internalRowSelection, setInternalRowSelection] = useState<RowSelectionState>({});
  const rowSelection = controlledRowSelection ?? internalRowSelection;
  const setRowSelection = controlledSetRowSelection ?? setInternalRowSelection;
  const [selectedRowCache, setSelectedRowCache] = useState<ReadonlyMap<string, T>>(
    () => new Map(getRowId ? initialSelectedRows.map(row => [getRowId(row), row]) : [])
  );


  // id->label cache per async multiselect filter, used to render the labels of
  // already-selected values without refetching the whole option list.
  const [asyncLabelCache, setAsyncLabelCache] = useState<Record<string, Record<string, string>>>({});
  const seedFilterLabels = useCallback((filterId: string, options: FilterOption[]) => {
    setAsyncLabelCache(prev => ({
      ...prev,
      [filterId]: { ...prev[filterId], ...Object.fromEntries(options.map(o => [o.value, o.label])) },
    }));
  }, []);
  const [textInputVals, setTextInputVals] = useState<Record<string, string>>(() => {
    const vals: Record<string, string> = {};
    initialFilters.forEach((f: { id: string; value: unknown }) => {
      const def = filters.find(fd => fd.id === f.id);
      if (def?.type === 'text') vals[f.id] = f.value as string;
    });
    return vals;
  });

  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) { isFirstRender.current = false; return; }
    // A filter change resets the result set, so go back to the first page to
    // avoid landing on a now out-of-range (empty) page.
    setPage(0);
    setRowSelection({});
    setSelectAll(false);
    if (persistFiltersInUrl) {
      window.history.replaceState(null, '', `?filter=${JSON.stringify(columnFilters)}`);
    }
  }, [columnFilters, persistFiltersInUrl]);

  const isFirstSortRender = useRef(true);
  useEffect(() => {
    if (isFirstSortRender.current) { isFirstSortRender.current = false; return; }
    // Sorting reorders the whole result set, so the current page no longer
    // shows the same slice: go back to the first page.
    setPage(0);
  }, [sorting]);

  const commitPageSize = () => {
    const parsed = Math.trunc(Number(pageSizeRef.current?.value));
    const next = !parsed || Number.isNaN(parsed) ? pageSize : Math.max(parsed, 1);
    if (pageSizeRef.current) pageSizeRef.current.value = String(next);
    if (next !== pageSize) {
      setPageSize(next);
      setPage(0);
    }
  };

  const dataQuery = useQuery({
    queryKey: [...queryKey, pageSize, columnFilters, sorting, page],
    queryFn: () =>
      fetchData({ limit: pageSize, offset: page * pageSize, filters: columnFilters, sorting }),
  });

  const items: T[] = dataQuery.data?.items ?? [];
  const total = dataQuery.data?.total ?? 0;
  const totalFiltered = dataQuery.data?.totalFiltered ?? total;
  const totalSelectable = dataQuery.data?.totalSelectable ?? 0;
  const filterCounts = dataQuery.data?.filterCounts;

  const currentSelectedRowCache = useMemo(
    () => persistSelectionAcrossPages && getRowId
      ? updateSelectedRowCache(selectedRowCache, items, rowSelection, getRowId)
      : selectedRowCache,
    [persistSelectionAcrossPages, getRowId, selectedRowCache, items, rowSelection]
  );

  useEffect(() => {
    setSelectedRowCache(currentSelectedRowCache);
  }, [currentSelectedRowCache]);

  const selectedRows = useMemo(
    () => persistSelectionAcrossPages
      ? [...currentSelectedRowCache.values()]
      : items.filter((item, index) => rowSelection[getRowId ? getRowId(item) : String(index)]),
    [persistSelectionAcrossPages, currentSelectedRowCache, items, rowSelection, getRowId]
  );

  const selectionEnabled = enableRowSelection !== undefined && enableRowSelection !== false;
  const resolvedColumns = useMemo(
    (): ColumnDef<DynamicTableFeatures, T, any>[] => {
      const suppliedColumns = typeof columns === 'function'
        ? columns({ setColumnFilters, selectAll, seedFilterLabels })
        : columns;
      if (!selectionEnabled) return suppliedColumns;
      return [
        {
          id: '__dynamic_table_selection__',
          meta: { className: 'dynamic-table__selection-cell' },
          cell: ({ row }) => {
            if (hideUnselectableCheckboxes && !row.getCanSelect()) return null;
            const label = getRowSelectionAriaLabel?.(row.original) ?? translate({
              key: 'table.select.item.label',
              replacements: [getRowAriaLabel?.(row.original) ?? row.id],
            });
            return (
              <Checkbox
                data-table-row-selection
                aria-label={label}
                checked={row.getIsSelected() || (selectAll && row.getCanSelect())}
                disabled={!row.getCanSelect()}
                onChange={row.getToggleSelectedHandler()}
                variant='small'
              />
            );
          },
        },
        ...suppliedColumns,
      ];
    },
    [columns, selectAll, seedFilterLabels, selectionEnabled, hideUnselectableCheckboxes, getRowSelectionAriaLabel, getRowAriaLabel, translate]
  );

  const defaultData = useMemo(() => [], []);
  const table = useTable<DynamicTableFeatures, T>({
    features: dynamicTableFeatures,
    data: items.length ? items : defaultData,
    columns: resolvedColumns,
    getRowId,
    rowCount: totalFiltered,
    state: { pagination, columnFilters, sorting, rowSelection },
    onPaginationChange: setPagination,
    onColumnFiltersChange: setColumnFilters,
    onSortingChange: setSorting,
    manualPagination: true,
    manualSorting: true,
    enableRowSelection: !selectionEnabled
      ? false
      : (row) =>
        (typeof enableRowSelection !== 'function' || enableRowSelection(row)) &&
        (!isRowSelectable || isRowSelectable(row.original, selectedRows)),
    enableSubRowSelection: true,
    enableMultiRowSelection: true,
    onRowSelectionChange: setRowSelection,
  });

  useEffect(() => {
    onSelectionChange?.(persistSelectionAcrossPages
      ? selectedRows
      : table.getSelectedRowModel().rows.map(row => row.original));
  }, [
    rowSelection,
    persistSelectionAcrossPages ? dataQuery.data : undefined,
    currentSelectedRowCache,
  ]);

  // Filter helpers
  const handleSelectChange = (data: MultiValue<FilterOption>, id: string) => {
    // Drop the filter entirely when nothing is selected, otherwise an empty
    // `{ id, value: [] }` entry lingers (keeping the "clear filters" button shown
    // and triggering a needless refetch).
    setColumnFilters([
      ...columnFilters.filter(f => f.id !== id),
      ...(data.length ? [{ id, value: data.map(d => d.value) }] : []),
    ]);
  };

  // The "clear filters" button should reflect the active filters, not the default
  // ones (e.g. a permanent `unreadOnly` default) nor leftover empty entries.
  const isMeaningfulFilter = (v: unknown) =>
    !(Array.isArray(v) && v.length === 0) && v !== '';
  const normalizeFilters = (fs: ColumnFiltersState) =>
    fs
      .filter(f => isMeaningfulFilter(f.value))
      .sort((a, b) => a.id.localeCompare(b.id));
  const hasActiveFilters =
    JSON.stringify(normalizeFilters(columnFilters)) !==
    JSON.stringify(normalizeFilters(defaultFilters));


  const getMultiselectValue = (id: string, options: FilterOption[]) => {
    const selected = (columnFilters.find(f => f.id === id)?.value as string[]) ?? [];
    return options.filter(o => selected.includes(o.value));
  };

  const debouncedTextChange = useMemo(() => {
    const byId: Record<string, (e: ChangeEvent<HTMLInputElement>) => void> = {};
    filters.forEach(f => {
      if (f.type === 'text') {
        byId[f.id] = debounce((e: ChangeEvent<HTMLInputElement>) => {
          setColumnFilters(prev => [
            ...prev.filter(cf => cf.id !== f.id),
            { id: f.id, value: e.target.value },
          ]);
        }, f.debounceMs ?? 500);
      }
    });
    return byId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bulk actions
  const actionSelectedRows = persistSelectionAcrossPages
    ? selectedRows
    : table.getSelectedRowModel().rows.map(row => row.original);
  const someSelected = selectionEnabled && (selectAll || (persistSelectionAcrossPages
    ? selectedRows.length > 0
    : table.getIsSomeRowsSelected() || table.getIsAllRowsSelected()));
  const selectedCount = selectAll ? totalSelectable : actionSelectedRows.length;
  const isFiltered = hasActiveFilters || totalFiltered < total;
  const counterCount = someSelected ? selectedCount : totalFiltered;
  const counterLabelKey = countLabelKey ?? 'table.rows.count.label';
  const counterLabel = translate({
    key: someSelected
      ? `${counterLabelKey}.selected`
      : isFiltered ? `${counterLabelKey}.found` : counterLabelKey,
    plural: counterCount > 1,
  });
  const counterSuffix = someSelected
    ? translate({
      key: `${counterLabelKey}.displayed`,
      plural: totalFiltered > 1,
      replacements: [totalFiltered.toLocaleString(language)],
    })
    : isFiltered
      ? translate({
        key: 'table.count.total.label',
        replacements: [total.toLocaleString(language)],
      })
      : '';

  const handleBulkAction = async (action: BulkAction<T>) => {
    const ctx: BulkActionContext = {
      refetch: () => queryClient.invalidateQueries({ queryKey }),
      resetFilters: () => setColumnFilters(defaultFilters),
    };
    await action.onClick(actionSelectedRows, selectAll, ctx);
    if (action.resetSelectionOnSuccess !== false) {
      table.resetRowSelection();
      setSelectAll(false);
    }
  };

  const renderFilterToolbar = () => {
    if (!filters.length) return null;
    return (
      <div data-table-filters className="d-flex flex-row gap-3 justify-content-start align-items-center flex-wrap">
        {filters.map(f => {
          if (f.type === 'multiselect') {
            const getCount = (v: string): number | undefined => {
              if (!f.countKey || !filterCounts) return undefined;
              return filterCounts[f.countKey]?.find(c => c.key === v)?.total;
            };
            if (f.loadOptions) {
              const loadOptions = f.loadOptions;
              const cache = asyncLabelCache[f.id] ?? {};
              const selectedIds = (columnFilters.find(cf => cf.id === f.id)?.value as string[]) ?? [];
              return (
                <AsyncSelect
                  key={f.id}
                  isMulti
                  cacheOptions
                  defaultOptions
                  // @ts-ignore
                  components={{ ValueContainer: SummaryValueContainer, Option: CustomOption, MultiValue: () => null }}
                  loadOptions={(input: string, callback: (options: FilterOption[]) => void) => {
                    loadOptions(input, opts => {
                      seedFilterLabels(f.id, opts);
                      callback(opts);
                    });
                  }}
                  isLoading={f.isLoading}
                  closeMenuOnSelect={false}
                  hideSelectedOptions={false}
                  isSearchable
                  isClearable={false}
                  labelKey={f.labelKey}
                  labelKeyAll={f.labelKeyAll}
                  getCount={getCount}
                  classNamePrefix="daikoku-select"
                  styles={menuStyle}
                  onChange={data => { seedFilterLabels(f.id, [...data]); handleSelectChange(data, f.id); }}
                  value={selectedIds.map(id => ({ label: cache[id] ?? id, value: id }))}
                />
              );
            }
            return (
              <Select
                key={f.id}
                isMulti
                // @ts-ignore
                components={{ ValueContainer: SummaryValueContainer, Option: CustomOption, MultiValue: () => null }}
                options={f.options ?? []}
                isLoading={f.isLoading}
                closeMenuOnSelect={false}
                hideSelectedOptions={false}
                isSearchable
                isClearable={false}
                labelKey={f.labelKey}
                labelKeyAll={f.labelKeyAll}
                getCount={getCount}
                classNamePrefix="daikoku-select"
                styles={menuStyle}
                onChange={data => handleSelectChange(data, f.id)}
                value={getMultiselectValue(f.id, f.options ?? [])}
              />
            );
          }
          if (f.type === 'text') {
            return (
              <div key={f.id} className="position-relative">
                <input
                  type="text"
                  className="form-control pe-5"
                  placeholder={f.placeholder ?? ''}
                  value={textInputVals[f.id] ?? ''}
                  onChange={e => {
                    setTextInputVals(prev => ({ ...prev, [f.id]: e.target.value }));
                    debouncedTextChange[f.id]?.(e);
                  }}
                />
                <Search
                  className="position-absolute"
                  style={{ right: '12px', top: '50%', transform: 'translateY(-50%)' }}
                />
              </div>
            );
          }
          if (f.type === 'boolean') {
            const boolVal = !!columnFilters.find(cf => cf.id === f.id)?.value;
            if (f.style === 'checkbox') {
              return (
                <label key={f.id} className="d-flex gap-2 align-items-center">
                  <Checkbox
                    defaultChecked={boolVal}
                    onChange={e =>
                      setColumnFilters(
                        e.target.checked
                          ? [...columnFilters.filter(cf => cf.id !== f.id), { id: f.id, value: true }]
                          : columnFilters.filter(cf => cf.id !== f.id)
                      )
                    }
                  />
                  {f.onLabel}
                </label>
              );
            }
            return (
              <div key={f.id} className="btn-group" role="group">
                <button
                  className={classNames('btn', { '--primary': boolVal, '--secondary': !boolVal })}
                  aria-pressed={boolVal}
                  onClick={() =>
                    setColumnFilters([
                      ...columnFilters.filter(cf => cf.id !== f.id),
                      { id: f.id, value: true },
                    ])
                  }
                >
                  {f.onLabel}
                </button>
                <button
                  className={classNames('btn', { '--primary': !boolVal, '--secondary': boolVal })}
                  aria-pressed={!boolVal}
                  onClick={() =>
                    setColumnFilters([
                      ...columnFilters.filter(cf => cf.id !== f.id),
                      { id: f.id, value: false },
                    ])
                  }
                >
                  {f.offLabel}
                </button>
              </div>
            );
          }
          return null;
        })}
        {hasActiveFilters && (
          <button
            className="btn --secondary"
            onClick={() => {
              setColumnFilters(defaultFilters);
              const textDefaults: Record<string, string> = {};
              filters.forEach(f => {
                if (f.type === 'text') textDefaults[f.id] = '';
              });
              setTextInputVals(textDefaults);
            }}
          >
            <RefreshCcw />
            {translate('table.filters.clear.label')}
          </button>
        )}
      </div>
    );
  };

  // When the table has a leading selection column, its header slot is the
  // "select all" checkbox rendered in renderSelectionHeader, so we skip it here.
  //
  // Sorting is `manual`, so toggling a header only updates the `sorting` state:
  // that state is part of the query key, so the change is what triggers a
  // refetch. Only accessor columns can sort (`getCanSort` requires an
  // `accessorFn`), so `display` columns stay plain headers without opting out.
  const renderColumnHeaders = (skipFirst = false) =>
    table
      .getAllLeafColumns()
      .slice(skipFirst ? 1 : 0)
      .filter(column => column.columnDef.meta?.hidden !== true)
      .map(column => {
        const title = column.columnDef.meta?.title;

        if (!column.getCanSort()) {
          return (
            <div key={column.id} className={column.columnDef.meta?.className}>
              {title}
            </div>
          );
        }

        const sorted = column.getIsSorted();
        return (
          <div
            key={column.id}
            className={column.columnDef.meta?.className}
            aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
          >
            <button
              type="button"
              className={classNames('dynamic-table__sort', { '--sorted': !!sorted })}
              onClick={column.getToggleSortingHandler()}
            >
              <span>{title}</span>
              {sorted === 'asc' && <ChevronUp />}
              {sorted === 'desc' && <ChevronDown />}
              {!sorted && <ChevronsUpDown className="--idle" />}
            </button>
          </div>
        );
      });

  const renderSelectionHeader = () => {
    if (!selectionEnabled) return null;
    const allLineSelected = table.getIsAllPageRowsSelected();
    const someLineSelected = table.getIsSomeRowsSelected() && !allLineSelected;
    return (
      <div className="select-all-row table-row table-header">
        <label className="notification-table-header dynamic-table__selection-cell">
          <Checkbox
            variant='small'
            state={someLineSelected ? "partial" : "default"}
            aria-label={translate('SelectAll')}
            checked={someLineSelected || allLineSelected}
            onChange={() => {
              if (selectAll) setSelectAll(false);
              handleToggleAllPageRowsSelected();
            }}
          />
        </label>
        {renderColumnHeaders(true)}
      </div>
    );
  };

  const renderBulkActions = () => (
    <div className="dynamic-table__bulk-actions">
      {bulkActions.map((action, i) => (
        <button
          key={i}
          className="btn --secondary --small"
          onClick={() => handleBulkAction(action)}
        >
          {action.label}
        </button>
      ))}
      {bulkActions.length > 0 && !persistSelectionAcrossPages && !selectAll &&
        table.getIsAllPageRowsSelected() &&
        table.getSelectedRowModel().rows.length < totalSelectable && (
          <button
            className="btn --secondary --small"
            onClick={() => setSelectAll(true)}
          >
            {translate({
              key: 'table.select.all.label',
              replacements: [totalSelectable.toLocaleString(language)],
            })}
          </button>
        )}
    </div>
  );

  // Toggle "select all" custom : contrairement au handler par défaut de
  // TanStack, on évalue isRowSelectable ligne par ligne en tenant compte des
  // lignes déjà cochées dans CE MÊME clic (pas seulement de la sélection
  // préexistante), pour éviter de cocher des lignes mutuellement incompatibles.
  const handleToggleAllPageRowsSelected = () => {
    const pageRows = table.getRowModel().rows;
    const allPageRowsSelected = table.getIsAllPageRowsSelected();

    if (allPageRowsSelected) {
      // Décoche les lignes de la page courante
      const newSelection = { ...rowSelection };
      pageRows.forEach(row => { delete newSelection[row.id]; });
      setRowSelection(newSelection);
      return;
    }

    const newSelection = { ...rowSelection };
    let accumulatedSelected = [...selectedRows];
    let noRowSelectable = true;

    pageRows.forEach(row => {
      if (newSelection[row.id]) return; // déjà sélectionnée
      const canSelect =
        (typeof enableRowSelection !== 'function' || enableRowSelection(row)) &&
        (!isRowSelectable || isRowSelectable(row.original, accumulatedSelected));
      if (canSelect) {
        noRowSelectable = false
        newSelection[row.id] = true;
        accumulatedSelected = [...accumulatedSelected, row.original];
      }
    });
    if (noRowSelectable) {
      if (!persistSelectionAcrossPages) setRowSelection({});
      return
    }
    setRowSelection(newSelection);
  };

  const pageCount = Math.max(1, Math.ceil(totalFiltered / pageSize));

  // Data-driven column widths: each column's meta.size (fr weight, default 1)
  // builds the grid track list, shared by the header row and every data row.
  // `minmax(0, …)` keeps every row's tracks identical: without it a flexible
  // `fr` track grows to its content's min-content width (worsened by the
  // `white-space: nowrap` on rows), so a row with long content gets misaligned.
  const visibleColumns = table
    .getAllLeafColumns()
    .filter(c => c.columnDef.meta?.hidden !== true);

  const gridTemplateColumns = visibleColumns
    .map(c => c.id === '__dynamic_table_selection__'
      ? '3rem'
      : `minmax(0, ${c.columnDef.meta?.size ?? 1}fr)`)
    .join(' ');

  const totalCells = visibleColumns.map(column => {
    const content = totalRow?.[column.id];

    return {
      id: column.id,
      className: column.columnDef.meta?.className,
      content,
      label: content === undefined ? undefined : column.columnDef.meta?.title,
    };
  });

  const showsEmptyState = !!dataQuery.data && total === 0 && emptyState !== undefined;
  const showsRows = !!dataQuery.data && !showsEmptyState;

  return (
    <div className={classNames('flex-grow-1 dynamic-table gap-2', tableClassName)}>
      <div className="table-header">
        {(toolbar) && (
          <div className="d-flex flex-row justify-content-end align-items-center">
            {toolbar && <div>{toolbar}</div>}
          </div>
        )}
        {renderFilterToolbar()}
        {dataQuery.data && (countLabelKey || someSelected) && (
          <div className={classNames('mt-2 table-header__counter', {
            '--highlighted': someSelected || isFiltered,
          })}>
            <span className="small">
              <span className="fw-bold">{counterCount.toLocaleString(language)}</span>
              {` ${counterLabel}${counterSuffix ? ` ${counterSuffix}` : ''}`}
            </span>
            {someSelected && renderBulkActions()}
          </div>
        )}
      </div>

      {dataQuery.isLoading && <Spinner />}

      {showsEmptyState && emptyState}

      {showsRows && (
        <>
          <div
            className={classNames('dynamic-table__data', dataClassName)}
            style={{ '--dt-cols': gridTemplateColumns } as React.CSSProperties}
          >
            {selectionEnabled
              ? renderSelectionHeader()
              : (
                <div className="select-all-row table-row table-header">
                  {renderColumnHeaders()}
                </div>
              )
            }
            <ul className="table-rows" aria-label={ariaLabel}>
              {table.getRowModel().rows.map(row => (
                <li
                  key={row.id}
                  tabIndex={-1}
                  aria-label={getRowAriaLabel?.(row.original)}
                  className={classNames('table-row', { '--highlighted': row.id === highlightedRowId })}
                >
                  {row.getAllCells().map(cell => (
                    (cell.column.columnDef.meta?.hidden !== true) && <div
                      key={cell.id}
                      className={cell.column.columnDef.meta?.className}
                      data-label={cell.column.columnDef.meta?.title || undefined}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
            {totalRow && (
              <div className="table-row table-total">
                {totalCells.map(cell => (
                  <div key={cell.id} className={cell.className} data-label={cell.label}>
                    {cell.content}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="dynamic-table__pagination position-relative d-flex align-items-center mt-3">
            <div className="flex-grow-1 d-flex align-items-center justify-content-center" style={{ gap: 16 }}>
              <Pagination
                containerClassName="pagination pagination--ds"
                previousLabel={<ChevronLeft />}
                nextLabel={<ChevronRight />}
                breakLabel={<Ellipsis />}
                breakClassName="break"
                breakLinkClassName="btn --ghost"
                pageCount={pageCount}
                forcePage={page}
                marginPagesDisplayed={1}
                pageRangeDisplayed={3}
                onPageChange={({ selected }) => setPage(selected)}
                pageClassName="page-selector"
                pageLinkClassName="btn --ghost"
                previousLinkClassName="btn --tertiary --icon"
                nextLinkClassName="btn --tertiary --icon"
                disabledLinkClassName="--disabled"
                activeClassName="active"
              />
            </div>
            <div className="dynamic-table__page-size position-absolute end-0 d-flex align-items-center">
              <input
                ref={pageSizeRef}
                type="text"
                inputMode="numeric"
                className="form-control"
                style={{ width: 64 }}
                defaultValue={pageSize}
                onChange={e => { e.target.value = e.target.value.replace(/\D/g, ''); }}
                onBlur={commitPageSize}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    commitPageSize();
                    e.currentTarget.blur();
                  }
                }}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
