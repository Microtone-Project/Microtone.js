// The table of a metainstrument's entries — a layer table, an FM rack, the FM
// Easy tab's operators. An entry has more fields than a pane is wide (a layer's
// are some 1,700 px), so its row WRAPS: css/microtone.css (`.entry-list`) goes
// by the width of the pane the table is in, never the window's, which says
// nothing in a split view.
//
//   roomy   a plain table
//   usual   a `wraps` table is a grid two lines to a row: the name over both,
//           then a column for loudness (mix, velocity), one for pitch (detune,
//           range) and one for the rest. The heading is laid out as the rows are
//   narrow  the heading goes and a row is a card: the name and the buttons,
//           then the same columns with each field's name above it (`data-label`)
//
// Rows and heading take their columns from the table's own grid (subgrid), so
// one edge runs down the list however wide a name or a translation is.
//
// The cells stay in one row of one <tbody> in every form: dragsort.js moves a
// whole entry, however many lines it is on.

const cellOf = (tag, role, [cls, label]) => {
  const cell = document.createElement(tag);
  cell.className = cls;
  // CSS that lays a row out as anything but a table row takes the table's
  // meaning from it for a screen reader: said outright, it stays.
  cell.setAttribute("role", role);
  if (tag === "th") cell.textContent = label;
  else if (label && cls !== "idxCell" && cls !== "nameCell") cell.dataset.label = label;
  return cell;
};

const rowOf = (...cells) => {
  const tr = document.createElement("tr");
  tr.setAttribute("role", "row");
  tr.append(...cells);
  return tr;
};

/**
 * An empty table for `columns`, each [cell class, heading]. Returns the box to
 * put in the page, the table, and the body that takes the rows (entryRow).
 * The box goes into a block: it is measured for the query, so it has no width of
 * its own to give a flex box or anything else that fits its content.
 */
export function entryTable(columns, { className = "", wraps = false } = {}) {
  const box = document.createElement("div");
  box.className = "entry-list";
  const table = document.createElement("table");
  table.className = `files-table meta-table entry-table${wraps ? " entry-wraps" : ""}${className ? ` ${className}` : ""}`;
  table.setAttribute("role", "table");
  const thead = document.createElement("thead");
  const tbody = document.createElement("tbody");
  for (const part of [thead, tbody]) part.setAttribute("role", "rowgroup");
  thead.append(rowOf(...columns.map((c) => cellOf("th", "columnheader", c))));
  table.append(thead, tbody);
  box.append(table);
  return { box, table, tbody };
}

/** A row of that table with its cells empty: {tr, cells}, by cell class. */
export function entryRow(columns) {
  const cells = Object.fromEntries(columns.map((c) => [c[0], cellOf("td", "cell", c)]));
  return { tr: rowOf(...Object.values(cells)), cells };
}
