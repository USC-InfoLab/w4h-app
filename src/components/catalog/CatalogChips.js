/**
 * Chips shared by the admin Datasets and Projects tables, so both read the same way:
 * projects carry a folder icon, datasets a database icon. Chips link within Admin home
 * (a project chip opens the Projects list on that project; a dataset chip, its dataset page).
 * Styles: ./catalog-table.css (loaded with this module).
 */
import { defineComponent, h } from 'vue';
import { RouterLink } from 'vue-router';
import './catalog-table.css';

const icon = (name) => h('i', { class: `bi bi-${name} me-1`, 'aria-hidden': 'true' });

/**
 * Linked projects: links for this lab's projects (`mine`: Map id → project), plain for others.
 * Archived projects are not in `mine` (the project menu), so they are marked by their own status.
 */
export const ProjectChips = defineComponent({
  name: 'ProjectChips',
  props: {
    projects: { type: Array, default: () => [] },
    mine: { type: Object, required: true },
    emptyText: { type: String, default: 'Not in a project' },
  },
  setup(props) {
    return () => {
      if (!props.projects?.length) {
        return h('span', { class: 'small text-muted fst-italic' }, props.emptyText);
      }
      return h(
        'div',
        { class: 'd-flex flex-wrap gap-1' },
        props.projects.map((p) => {
          if (p.status === 'archived') {
            return h(
              RouterLink,
              {
                key: p.id,
                class: 'catalog-chip catalog-chip--archived text-decoration-none',
                to: { name: 'adminProjects', query: { status: 'archived', highlight: String(p.id) } },
                title: 'Archived project: restore it from Projects',
              },
              () => [icon('folder'), p.name, h('span', { class: 'badge text-bg-secondary ms-1' }, 'Archived')]
            );
          }
          const mineRow = props.mine.get(String(p.id));
          return mineRow
            ? h(
                RouterLink,
                {
                  key: p.id,
                  class: 'catalog-chip text-decoration-none',
                  to: { name: 'adminProjects', query: { highlight: String(mineRow.id) } },
                },
                () => [icon('folder'), p.name]
              )
            : h('span', { key: p.id, class: 'catalog-chip catalog-chip--other', title: 'Another lab’s project' }, [
                icon('folder'),
                p.name,
              ]);
        })
      );
    };
  },
});

/**
 * Datasets: link to the dataset page; dashed when shared by another lab.
 * Each chip carries its own size (`N tables`, or Empty), so a count is never detached from its dataset.
 */
export const DatasetChips = defineComponent({
  name: 'DatasetChips',
  props: {
    datasets: { type: Array, default: () => [] },
    emptyText: { type: String, default: 'No datasets' },
  },
  setup(props) {
    return () => {
      if (!props.datasets?.length) {
        return h('span', { class: 'small text-muted fst-italic' }, props.emptyText);
      }
      return h(
        'div',
        { class: 'd-flex flex-wrap gap-1' },
        props.datasets.map((d) =>
          h(
            RouterLink,
            {
              key: d.id,
              class: ['catalog-chip', 'text-decoration-none', { 'catalog-chip--other': d.source_kind === 'shared' }],
              to: { name: 'adminDatasetsEdit', params: { id: d.id } },
              title: d.source_kind === 'shared' ? `Shared by ${d.team_name || 'another lab'}` : undefined,
            },
            () => {
              const n = Number(d.table_count ?? 0);
              return [
                icon('database'),
                d.name || d.id,
                n
                  ? h('span', { class: 'catalog-chip__count ms-1' }, `· ${n} ${n === 1 ? 'table' : 'tables'}`)
                  : h('span', { class: 'badge text-bg-warning-subtle text-warning-emphasis border ms-1' }, 'Empty'),
              ];
            }
          )
        )
      );
    };
  },
});
