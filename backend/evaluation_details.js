async (link, { fields, questionPattern, emptyPattern, remarkStatusPattern, loginSelector }) => {
  const href = link.getAttribute('value') || link.getAttribute('href');
  if (!href || link.title === 'Delete') return { state: 'invalid' };
  const url = new URL(href, location.href);
  if (url.protocol !== 'https:' || url.origin !== location.origin) return { state: 'invalid' };

  let response, html;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      mode: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    });
    if (response.status === 401) return { state: 'expired' };
    if (!response.ok) return { state: 'failed' };
    html = await response.text();
  } catch (error) {
    return { state: error.name === 'TimeoutError' ? 'timeout' : 'failed' };
  }

  const document = new DOMParser().parseFromString(html, 'text/html');
  if (document.querySelector(loginSelector)) return { state: 'expired' };
  for (const hidden of document.querySelectorAll('[hidden], [aria-hidden="true"], script, style')) hidden.remove();
  const normalized = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const empty = new RegExp(emptyPattern, 'i');
  const question = new RegExp(questionPattern, 'i');
  const remarkStatus = new RegExp(remarkStatusPattern, 'i');
  const noRecords = [...document.querySelectorAll('p, div, span, td')].some((node) =>
    !node.children.length && empty.test(node.textContent.trim().replace(/\s+/g, ' ')));

  // Resolve merged headers before projecting just the academic fields.
  const tables = [...document.querySelectorAll('table')].flatMap((table) => {
    const rows = [...table.rows];
    const headerStart = table.tHead ? 0 : rows.findIndex((row) => row.cells.length && [...row.cells].every((cell) => cell.tagName === 'TH'));
    if (headerStart < 0) return [];
    const firstData = rows.findIndex((row, index) => index > headerStart && [...row.cells].some((cell) => cell.tagName === 'TD'));
    const headerEnd = table.tHead ? table.tHead.rows.length : firstData < 0 ? rows.length : firstData;
    const grid = Array.from(rows, () => []);
    for (const [index, row] of rows.entries()) {
      let column = 0;
      for (const cell of row.cells) {
        while (grid[index][column]) column += 1;
        let end = Math.min(index + cell.rowSpan, rows.length);
        if (!cell.rowSpan) {
          const nextGroup = rows.findIndex((item, position) => position > index && item.parentElement !== row.parentElement);
          end = nextGroup < 0 ? rows.length : nextGroup;
        }
        for (let y = index; y < end; y += 1) {
          for (let x = column; x < column + cell.colSpan; x += 1) grid[y][x] = cell;
        }
        column += cell.colSpan;
      }
    }
    const header = grid[headerEnd - 1] ?? [];
    const columns = header.flatMap((cell, index) => {
      const name = normalized(cell.textContent);
      return fields.includes(name) || question.test(name) ? [{ index, name }] : [];
    });
    if (!columns.length) return [];
    const projected = document.createElement('table');
    const headings = projected.insertRow();
    for (const { name } of columns) {
      const cell = document.createElement('th');
      cell.textContent = name;
      headings.append(cell);
    }
    for (let i = headerEnd; i < rows.length; i += 1) {
      const row = rows[i];
      if (row.parentElement === table.tFoot || ![...row.cells].some((cell) => cell.tagName === 'TD')) continue;
      const target = projected.insertRow();
      if (row.cells.length === 1 && empty.test(row.cells[0].textContent.trim())) {
        target.insertCell().textContent = row.cells[0].textContent;
        continue;
      }
      if (grid[i].length !== header.length || columns.some(({ index }) => !grid[i][index])) {
        target.insertCell();
        continue;
      }
      for (const { index, name } of columns) {
        const value = grid[i][index].textContent.trim();
        target.insertCell().textContent = name !== 'remarks' || remarkStatus.test(value) ? value : '';
      }
    }
    return [projected.outerHTML];
  });
  return { state: 'ok', tables, noRecords };
};
