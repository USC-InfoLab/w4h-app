/**
 * Column sorting for the admin catalog tables (Datasets, Projects), so both behave the same:
 * click a header to sort by it, click again to reverse. Text columns start A→Z, number
 * columns start largest first. Ties fall back to the name, so the order is always stable.
 */
import { computed, defineComponent, h, ref, unref } from 'vue';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function compare(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a ?? ''), String(b ?? ''));
}

/**
 * @param rows ref/computed array to sort
 * @param columns { key: { value: (row) => string|number, numeric?: boolean } }; must include `name`
 * @param initial starting column key (default 'name')
 */
export function useCatalogSort(rows, columns, initial = 'name') {
  const key = ref(initial);
  const dir = ref(columns[initial]?.numeric ? 'desc' : 'asc');

  function toggle(next) {
    if (key.value === next) {
      dir.value = dir.value === 'asc' ? 'desc' : 'asc';
      return;
    }
    key.value = next;
    dir.value = columns[next]?.numeric ? 'desc' : 'asc';
  }

  const sorted = computed(() => {
    const col = columns[key.value] || columns.name;
    const byName = columns.name.value;
    const sign = dir.value === 'asc' ? 1 : -1;
    return [...(unref(rows) || [])].sort(
      (a, b) => sign * compare(col.value(a), col.value(b)) || compare(byName(a), byName(b))
    );
  });

  return { sortKey: key, sortDir: dir, toggle, sorted };
}

/** A sortable <th>: `<SortHeader :sort="sort" column="name">Dataset</SortHeader>`. */
export const SortHeader = defineComponent({
  name: 'SortHeader',
  props: {
    sort: { type: Object, required: true },
    column: { type: String, required: true },
  },
  setup(props, { slots }) {
    return () => {
      const active = unref(props.sort.sortKey) === props.column;
      const dir = unref(props.sort.sortDir);
      const iconName = !active ? 'arrow-down-up' : dir === 'asc' ? 'sort-up' : 'sort-down';
      return h(
        'th',
        { scope: 'col', 'aria-sort': active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none' },
        h(
          'button',
          {
            type: 'button',
            class: ['catalog-sort', { 'catalog-sort--active': active }],
            onClick: () => props.sort.toggle(props.column),
          },
          [slots.default?.(), h('i', { class: `bi bi-${iconName} ms-1`, 'aria-hidden': 'true' })]
        )
      );
    };
  },
});
