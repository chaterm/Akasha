const prop = (key: string, value: string) =>
  `<property name="${key}">${value}</property>`;
const ref = (key: string, id: string) => prop(key, `<id name="id">${id}</id>`);
const row = (cls: string, id: number, body: string) =>
  `<object class="${cls}"><id name="id">${id}</id>${body}</object>`;
const date = prop('lastModificationDate', '2019-01-02 03:04:05.001');
const current = prop('contentStatus', 'current');
const rev =
  current + date + ref('originalVersion', '10') + prop('title', 'Old page');
const file = date + ref('containerContent', '10') + prop('title', 'old.png');
const body = (id: number, owner: number) =>
  row(
    'BodyContent',
    id,
    `<property name="content" class="Page"><id name="id">${owner}</id></property>` +
      prop('body', '<![CDATA[<p>formerly published</p>]]>'),
  );
const archive = (xml: string) =>
  Buffer.from(
    `<?xml version="1.0"?><hibernate-generic>${xml}</hibernate-generic>`,
  );
export const confluenceXmlFixture = archive(
  row('Space', 1, prop('key', 'open')) +
    row('Page', 10, current + ref('space', '1') + prop('version', '4')) +
    row('Page', 20, rev + prop('version', '1')) +
    row('Page', 21, rev + prop('version', '2')) +
    row('Page', 22, rev + prop('version', '3')) +
    row(
      'Page',
      23,
      prop('contentStatus', 'draft') + ref('originalVersion', '10'),
    ) +
    body(50, 20) +
    body(51, 21) +
    row('Attachment', 30, current + file + prop('version', '2')) +
    row(
      'Attachment',
      31,
      current + file + ref('originalVersion', '30') + prop('version', '1'),
    ) +
    row(
      'Attachment',
      32,
      prop('contentStatus', 'deleted') + file + prop('version', '1'),
    ),
);
