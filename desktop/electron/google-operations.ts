import { createHash, randomUUID } from 'node:crypto';
import {
  googleId as id,
  googleText as text,
  googleExact as exact,
  googleRectangleValues,
  MAX_SHEET_GRID_CELLS,
  MAX_SHEET_GRID_ROWS,
} from './google-validation';
import { EXTENDED_GOOGLE_OPERATIONS, extendedGoogleCatalog, type ExtendedGoogleOperation } from './google-extended-operations';
import type { GoogleService } from '../src/google-services';
import { googleMailMessage } from './google-mail';
const scope = (name: string) => 'https://www.googleapis.com/auth/' + name;
export const GOOGLE_OPERATIONS = [
  'drive.list',
  'docs.get',
  'docs.create',
  'docs.appendText',
  'sheets.get',
  'sheets.values.get',
  'sheets.create',
  'sheets.values.update',
  'slides.get',
  'slides.create',
  'slides.appendTextSlide',
  'gmail.list',
  'gmail.get',
  'gmail.draft',
  'gmail.send',
  'calendar.list',
  'calendar.events',
  'calendar.createEvent',
  'tasks.lists',
  'tasks.list',
  'tasks.create',
  'tasks.complete',
  'chat.spaces',
  'chat.messages',
  'chat.send',
  'meet.get',
  ...(Object.keys(EXTENDED_GOOGLE_OPERATIONS) as ExtendedGoogleOperation[]),
] as const;
export type GoogleOperation = (typeof GOOGLE_OPERATIONS)[number];
/** Discovery gives models the actual bounded contract instead of asking them to invent API arguments. */
const legacyGoogleCatalog: [string, string[], string[]][] = [
  ['drive.list', ['query?', 'pageToken?', 'driveId?', 'includeItemsFromAllDrives? (default true)'], []],
  ['docs.get', ['documentId'], []],
  ['docs.create', [], ['title']],
  ['docs.appendText', ['documentId'], ['text', 'requiredRevisionId']],
  ['sheets.get', ['spreadsheetId', 'ranges? (array, max 10)', 'includeGridData? (boolean, requires ranges)'], []],
  [
    'sheets.values.get',
    [
      'spreadsheetId',
      'range',
      'valueRenderOption? (FORMATTED_VALUE|UNFORMATTED_VALUE|FORMULA)',
      'dateTimeRenderOption?',
      'majorDimension?',
    ],
    [],
  ],
  ['sheets.create', [], ['title', 'sheets? (tab titles array, max 20)', 'locale? (e.g. th_TH)', 'timeZone? (e.g. Asia/Bangkok)']],
  [
    'sheets.values.update',
    ['spreadsheetId', 'range (explicit A1 or A1:B2 rectangle)'],
    [
      `values (at most ${MAX_SHEET_GRID_CELLS} scalar cells / ${MAX_SHEET_GRID_ROWS} rows matching the rectangle)`,
      'valueInputOption? (RAW|USER_ENTERED, default RAW)',
    ],
  ],
  ['slides.get', ['presentationId'], []],
  ['slides.create', [], ['title']],
  ['slides.appendTextSlide', ['presentationId'], ['text', 'requiredRevisionId']],
  ['gmail.list', ['query?', 'pageToken?'], []],
  ['gmail.get', ['messageId'], []],
  ['gmail.draft', [], ['to (email array)', 'subject', 'text', 'cc?', 'bcc?', 'threadId?', 'inReplyTo?']],
  ['gmail.send', [], ['to (email array)', 'subject', 'text', 'cc?', 'bcc?', 'threadId?', 'inReplyTo?']],
  ['calendar.list', ['pageToken?'], []],
  ['calendar.events', ['calendarId', 'timeMin (RFC3339)', 'timeMax (RFC3339)', 'pageToken?'], []],
  [
    'calendar.createEvent',
    ['calendarId'],
    ['summary', 'text?', 'start (RFC3339 with offset)', 'end (RFC3339 with offset)', 'attendees? (email array)'],
  ],
  ['tasks.lists', ['pageToken?'], []],
  ['tasks.list', ['tasklistId', 'pageToken?'], []],
  ['tasks.create', ['tasklistId'], ['title', 'text?']],
  ['tasks.complete', ['tasklistId', 'taskId'], []],
  ['chat.spaces', ['pageToken?'], []],
  ['chat.messages', ['spaceId', 'pageToken?'], []],
  ['chat.send', ['spaceId'], ['text']],
  ['meet.get', ['spaceId'], []],
];
export const googleOperationCatalog = legacyGoogleCatalog
  .map(([operation, params, body]) => ({ operation, params, body }))
  .concat(extendedGoogleCatalog);
export type GoogleRequest = { operation: GoogleOperation; params?: Record<string, any>; body?: Record<string, any> };
export function googleOperationServices(operation: string, write: boolean): GoogleService[] {
  const [service] = operation.split('.');
  if (service === 'gmail') {
    if (operation === 'gmail.send') return ['gmail-send'];
    if (operation === 'gmail.draft' || operation === 'gmail.drafts.delete' || operation === 'gmail.drafts.update') return ['gmail-draft'];
    if (operation.startsWith('gmail.drafts.')) return ['gmail-read', 'gmail-draft'];
    if (write) return ['gmail-manage'];
    return ['gmail-read'];
  }
  if (service === 'drive') return write ? ['drive'] : ['documents', 'drive-read', 'drive'];
  if (service === 'docs' || service === 'sheets' || service === 'slides')
    return write ? ['documents', service, 'drive'] : ['documents', service, 'drive-read', 'drive'];
  if (service === 'calendar') return write ? ['calendar'] : ['calendar-read', 'calendar'];
  if (['tasks', 'chat', 'meet', 'forms', 'appscript'].includes(service)) return [service as GoogleService];
  throw new Error('GOOGLE_OPERATION_UNSUPPORTED');
}
function validReadInstant(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 50 ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    return false;
  const day = new Date(value.slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value.slice(0, 10);
}

export function googleInvocation(request: GoogleRequest) {
  exact(request, ['operation', 'params', 'body']);
  if (!GOOGLE_OPERATIONS.includes(request.operation)) throw new Error('GOOGLE_OPERATION_UNSUPPORTED');
  const p = request.params || {},
    b = request.body || {};
  if (Object.hasOwn(EXTENDED_GOOGLE_OPERATIONS, request.operation)) {
    const definition = EXTENDED_GOOGLE_OPERATIONS[request.operation as ExtendedGoogleOperation];
    const call = definition.invoke(p, b);
    const method = call.method || 'GET';
    return {
      ...call,
      method,
      operation: request.operation,
      scopes: definition.scopes.map(scope),
      services: googleOperationServices(request.operation, method !== 'GET'),
      write: method !== 'GET',
      digest: createHash('sha256')
        .update(JSON.stringify([request.operation, call.url, method, call.body, call.payload, call.preflight]))
        .digest('hex'),
      preview: JSON.stringify(request),
    };
  }
  let url = '',
    method = 'GET',
    body: object | undefined,
    maxResponseBytes: number | undefined;
  let scopes: string[] = [];
  const docRead = ['drive.file', 'drive.readonly', 'drive'];
  const page = () => {
    if (p.pageToken !== undefined) return text(p.pageToken, 2000);
    return '';
  };
  switch (request.operation) {
    case 'drive.list':
      exact(p, ['query', 'pageToken', 'driveId', 'includeItemsFromAllDrives']);
      exact(b, []);
      if (
        (p.includeItemsFromAllDrives !== undefined && typeof p.includeItemsFromAllDrives !== 'boolean') ||
        (p.driveId !== undefined && p.includeItemsFromAllDrives === false)
      )
        throw new Error('INVALID_GOOGLE_INPUT');
      url =
        'https://www.googleapis.com/drive/v3/files?' +
        new URLSearchParams({
          pageSize: '20',
          fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType,webViewLink,capabilities)',
          q: p.query ? text(p.query, 500) : 'trashed = false',
          pageToken: page(),
          supportsAllDrives: 'true',
          includeItemsFromAllDrives: String(p.includeItemsFromAllDrives !== false),
          corpora: p.driveId !== undefined ? 'drive' : p.includeItemsFromAllDrives === false ? 'user' : 'allDrives',
          ...(p.driveId !== undefined ? { driveId: id(p.driveId) } : {}),
        });
      scopes = docRead;
      break;
    case 'docs.get':
      exact(p, ['documentId']);
      exact(b, []);
      url = 'https://docs.googleapis.com/v1/documents/' + id(p.documentId) + '?includeTabsContent=true';
      scopes = [...docRead, 'documents', 'documents.readonly'];
      break;
    case 'docs.create':
      exact(p, []);
      exact(b, ['title']);
      url = 'https://docs.googleapis.com/v1/documents';
      method = 'POST';
      body = { title: text(b.title, 200) };
      scopes = ['drive.file', 'documents', 'drive'];
      break;
    case 'docs.appendText':
      exact(p, ['documentId']);
      exact(b, ['text', 'requiredRevisionId']);
      url = 'https://docs.googleapis.com/v1/documents/' + id(p.documentId) + ':batchUpdate';
      method = 'POST';
      body = {
        writeControl: { requiredRevisionId: text(b.requiredRevisionId, 2000) },
        requests: [{ insertText: { endOfSegmentLocation: {}, text: text(b.text) } }],
      };
      scopes = ['drive.file', 'documents', 'drive'];
      break;
    case 'sheets.get': {
      exact(p, ['spreadsheetId', 'ranges', 'includeGridData']);
      exact(b, []);
      if (p.includeGridData !== undefined && typeof p.includeGridData !== 'boolean') throw new Error('INVALID_GOOGLE_INPUT');
      if (p.ranges !== undefined && (!Array.isArray(p.ranges) || !p.ranges.length || p.ranges.length > 10))
        throw new Error('INVALID_GOOGLE_INPUT');
      if (p.includeGridData === true && !p.ranges?.length) throw new Error('INVALID_GOOGLE_INPUT');
      const includeGrid = p.includeGridData === true;
      const qs = new URLSearchParams({
        includeGridData: String(includeGrid),
        fields: includeGrid
          ? 'spreadsheetId,spreadsheetUrl,properties(title,locale,timeZone),namedRanges,sheets(properties(sheetId,title,index,sheetType,hidden,gridProperties,tabColorStyle),merges,basicFilter,conditionalFormats,charts(chartId,spec(title)),data(startRow,startColumn,rowData(values(formattedValue,userEnteredValue,effectiveValue,effectiveFormat(numberFormat,backgroundColor,textFormat(bold,italic)),note,dataValidation))))'
          : 'spreadsheetId,spreadsheetUrl,properties(title,locale,timeZone),namedRanges,sheets(properties(sheetId,title,index,sheetType,hidden,gridProperties,tabColorStyle),merges,basicFilter,filterViews(filterViewId,title,range),conditionalFormats,charts(chartId,spec(title)),protectedRanges(protectedRangeId,description,range,warningOnly))',
      });
      if (p.ranges) {
        for (const r of p.ranges) qs.append('ranges', text(r, 200));
      }
      url = 'https://sheets.googleapis.com/v4/spreadsheets/' + id(p.spreadsheetId) + '?' + qs;
      if (includeGrid) maxResponseBytes = 2_500_000;
      scopes = [...docRead, 'spreadsheets', 'spreadsheets.readonly'];
      break;
    }
    case 'sheets.values.get': {
      exact(p, ['spreadsheetId', 'range', 'valueRenderOption', 'dateTimeRenderOption', 'majorDimension']);
      exact(b, []);
      const renderOpts = ['FORMATTED_VALUE', 'UNFORMATTED_VALUE', 'FORMULA'];
      const dateOpts = ['SERIAL_NUMBER', 'FORMATTED_STRING'];
      const dimOpts = ['ROWS', 'COLUMNS'];
      if (p.valueRenderOption !== undefined && !renderOpts.includes(p.valueRenderOption)) throw new Error('INVALID_GOOGLE_INPUT');
      if (p.dateTimeRenderOption !== undefined && !dateOpts.includes(p.dateTimeRenderOption)) throw new Error('INVALID_GOOGLE_INPUT');
      if (p.majorDimension !== undefined && !dimOpts.includes(p.majorDimension)) throw new Error('INVALID_GOOGLE_INPUT');
      const qs = new URLSearchParams();
      if (p.valueRenderOption) qs.set('valueRenderOption', p.valueRenderOption);
      if (p.dateTimeRenderOption) qs.set('dateTimeRenderOption', p.dateTimeRenderOption);
      if (p.majorDimension) qs.set('majorDimension', p.majorDimension);
      const qstr = qs.toString();
      url =
        'https://sheets.googleapis.com/v4/spreadsheets/' +
        id(p.spreadsheetId) +
        '/values/' +
        encodeURIComponent(text(p.range, 200)) +
        (qstr ? '?' + qstr : '');
      maxResponseBytes = 2_500_000;
      scopes = [...docRead, 'spreadsheets', 'spreadsheets.readonly'];
      break;
    }
    case 'sheets.create': {
      exact(p, []);
      exact(b, ['title', 'sheets', 'locale', 'timeZone']);
      const props: Record<string, string> = { title: text(b.title, 200) };
      if (b.locale !== undefined) {
        if (typeof b.locale !== 'string' || !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(b.locale)) throw new Error('INVALID_GOOGLE_INPUT');
        props.locale = b.locale;
      }
      if (b.timeZone !== undefined) {
        if (typeof b.timeZone !== 'string' || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(b.timeZone) || b.timeZone.length > 64)
          throw new Error('INVALID_GOOGLE_INPUT');
        props.timeZone = b.timeZone;
      }
      let initialSheets: { properties: { title: string } }[] | undefined;
      if (b.sheets !== undefined) {
        if (!Array.isArray(b.sheets) || !b.sheets.length || b.sheets.length > 20) throw new Error('INVALID_GOOGLE_INPUT');
        const names = b.sheets.map((name: unknown) => text(name, 100));
        if (new Set(names).size !== names.length) throw new Error('INVALID_GOOGLE_INPUT');
        initialSheets = names.map((title: string) => ({ properties: { title } }));
      }
      url = 'https://sheets.googleapis.com/v4/spreadsheets';
      method = 'POST';
      body = { properties: props, ...(initialSheets ? { sheets: initialSheets } : {}) };
      scopes = ['drive.file', 'spreadsheets', 'drive'];
      break;
    }
    case 'sheets.values.update': {
      exact(p, ['spreadsheetId', 'range']);
      exact(b, ['values', 'valueInputOption']);
      if (b.valueInputOption !== undefined && !['RAW', 'USER_ENTERED'].includes(b.valueInputOption))
        throw new Error('INVALID_GOOGLE_INPUT');
      const grid = googleRectangleValues(p.range, b.values);
      const valueInputOption = b.valueInputOption || 'RAW';
      url =
        'https://sheets.googleapis.com/v4/spreadsheets/' +
        id(p.spreadsheetId) +
        '/values/' +
        encodeURIComponent(p.range) +
        '?valueInputOption=' +
        valueInputOption;
      method = 'PUT';
      body = { values: grid };
      scopes = ['drive.file', 'spreadsheets', 'drive'];
      break;
    }
    case 'slides.get':
      exact(p, ['presentationId']);
      exact(b, []);
      url = 'https://slides.googleapis.com/v1/presentations/' + id(p.presentationId);
      scopes = [...docRead, 'presentations', 'presentations.readonly'];
      break;
    case 'slides.create':
      exact(p, []);
      exact(b, ['title']);
      url = 'https://slides.googleapis.com/v1/presentations';
      method = 'POST';
      body = { title: text(b.title, 200) };
      scopes = ['drive.file', 'presentations', 'drive'];
      break;
    case 'slides.appendTextSlide': {
      exact(p, ['presentationId']);
      exact(b, ['text', 'requiredRevisionId']);
      const slide = 'step_' + randomUUID().replaceAll('-', ''),
        box = 'step_' + randomUUID().replaceAll('-', '');
      url = 'https://slides.googleapis.com/v1/presentations/' + id(p.presentationId) + ':batchUpdate';
      method = 'POST';
      scopes = ['drive.file', 'presentations', 'drive'];
      body = {
        writeControl: { requiredRevisionId: text(b.requiredRevisionId, 2000) },
        requests: [
          { createSlide: { objectId: slide, slideLayoutReference: { predefinedLayout: 'BLANK' } } },
          {
            createShape: {
              objectId: box,
              shapeType: 'TEXT_BOX',
              elementProperties: {
                pageObjectId: slide,
                size: { width: { magnitude: 600, unit: 'PT' }, height: { magnitude: 300, unit: 'PT' } },
                transform: { scaleX: 1, scaleY: 1, translateX: 40, translateY: 30, unit: 'PT' },
              },
            },
          },
          { insertText: { objectId: box, text: text(b.text) } },
        ],
      };
      break;
    }
    case 'gmail.list':
      exact(p, ['query', 'pageToken']);
      exact(b, []);
      url =
        'https://gmail.googleapis.com/gmail/v1/users/me/messages?' +
        new URLSearchParams({ maxResults: '20', q: p.query ? text(p.query, 500) : '', pageToken: page() });
      scopes = ['gmail.readonly', 'gmail.modify'];
      break;
    case 'gmail.get':
      exact(p, ['messageId']);
      exact(b, []);
      url = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/' + id(p.messageId) + '?format=full';
      scopes = ['gmail.readonly', 'gmail.modify'];
      break;
    case 'gmail.draft':
    case 'gmail.send': {
      exact(p, []);
      const message = googleMailMessage(b);
      method = 'POST';
      const draft = request.operation === 'gmail.draft';
      url = 'https://gmail.googleapis.com/gmail/v1/users/me/' + (draft ? 'drafts' : 'messages/send');
      body = draft ? { message } : message;
      scopes = draft ? ['gmail.compose', 'gmail.modify'] : ['gmail.send', 'gmail.compose', 'gmail.modify'];
      break;
    }
    case 'calendar.list':
      exact(p, ['pageToken']);
      exact(b, []);
      url = 'https://www.googleapis.com/calendar/v3/users/me/calendarList?' + new URLSearchParams({ maxResults: '20', pageToken: page() });
      scopes = ['calendar.calendarlist.readonly'];
      break;
    case 'calendar.events':
      exact(p, ['calendarId', 'timeMin', 'timeMax', 'pageToken']);
      exact(b, []);
      if (![p.timeMin, p.timeMax].every(validReadInstant) || Date.parse(p.timeMax) <= Date.parse(p.timeMin))
        throw new Error('INVALID_GOOGLE_INPUT');
      url =
        'https://www.googleapis.com/calendar/v3/calendars/' +
        encodeURIComponent(text(p.calendarId, 254)) +
        '/events?' +
        new URLSearchParams({
          maxResults: '20',
          singleEvents: 'true',
          orderBy: 'startTime',
          timeMin: text(p.timeMin, 50),
          timeMax: text(p.timeMax, 50),
          pageToken: page(),
        });
      scopes = ['calendar.events', 'calendar.events.readonly'];
      break;
    case 'calendar.createEvent': {
      exact(p, ['calendarId']);
      exact(b, ['summary', 'text', 'start', 'end', 'attendees']);
      if (
        !Number.isFinite(Date.parse(b.start)) ||
        !Number.isFinite(Date.parse(b.end)) ||
        Date.parse(b.end) <= Date.parse(b.start) ||
        !/(Z|[+-]\d{2}:\d{2})$/.test(b.start) ||
        !/(Z|[+-]\d{2}:\d{2})$/.test(b.end)
      )
        throw new Error('INVALID_GOOGLE_INPUT');
      if (
        b.attendees !== undefined &&
        (!Array.isArray(b.attendees) ||
          b.attendees.length > 20 ||
          b.attendees.some((v: any) => typeof v !== 'string' || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(v)))
      )
        throw new Error('INVALID_GOOGLE_INPUT');
      url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(text(p.calendarId, 254)) + '/events?sendUpdates=all';
      method = 'POST';
      scopes = ['calendar.events'];
      body = {
        summary: text(b.summary, 200),
        ...(b.text ? { description: text(b.text) } : {}),
        start: { dateTime: b.start },
        end: { dateTime: b.end },
        ...(b.attendees ? { attendees: b.attendees.map((email: string) => ({ email })) } : {}),
      };
      break;
    }
    case 'tasks.lists':
      exact(p, ['pageToken']);
      exact(b, []);
      url = 'https://tasks.googleapis.com/tasks/v1/users/@me/lists?' + new URLSearchParams({ maxResults: '20', pageToken: page() });
      scopes = ['tasks'];
      break;
    case 'tasks.list':
      exact(p, ['tasklistId', 'pageToken']);
      exact(b, []);
      url =
        'https://tasks.googleapis.com/tasks/v1/lists/' +
        id(p.tasklistId) +
        '/tasks?' +
        new URLSearchParams({ maxResults: '20', pageToken: page() });
      scopes = ['tasks'];
      break;
    case 'tasks.create':
      exact(p, ['tasklistId']);
      exact(b, ['title', 'text']);
      url = 'https://tasks.googleapis.com/tasks/v1/lists/' + id(p.tasklistId) + '/tasks';
      method = 'POST';
      body = { title: text(b.title, 200), ...(b.text ? { notes: text(b.text) } : {}) };
      scopes = ['tasks'];
      break;
    case 'tasks.complete':
      exact(p, ['tasklistId', 'taskId']);
      exact(b, []);
      url = 'https://tasks.googleapis.com/tasks/v1/lists/' + id(p.tasklistId) + '/tasks/' + id(p.taskId);
      method = 'PATCH';
      body = { status: 'completed' };
      scopes = ['tasks'];
      break;
    case 'chat.spaces':
      exact(p, ['pageToken']);
      exact(b, []);
      url = 'https://chat.googleapis.com/v1/spaces?' + new URLSearchParams({ pageSize: '20', pageToken: page() });
      scopes = ['chat.spaces.readonly'];
      break;
    case 'chat.messages':
      exact(p, ['spaceId', 'pageToken']);
      exact(b, []);
      url =
        'https://chat.googleapis.com/v1/spaces/' +
        id(p.spaceId) +
        '/messages?' +
        new URLSearchParams({ pageSize: '20', pageToken: page() });
      scopes = ['chat.messages.readonly'];
      break;
    case 'chat.send':
      exact(p, ['spaceId']);
      exact(b, ['text']);
      url = 'https://chat.googleapis.com/v1/spaces/' + id(p.spaceId) + '/messages?requestId=' + randomUUID();
      method = 'POST';
      body = { text: text(b.text, 4000) };
      scopes = ['chat.messages.create'];
      break;
    case 'meet.get':
      exact(p, ['spaceId']);
      exact(b, []);
      url = 'https://meet.googleapis.com/v2/spaces/' + id(p.spaceId);
      scopes = ['meetings.space.readonly'];
      break;
  }
  const digest = createHash('sha256')
    .update(JSON.stringify([request.operation, url, method, body]))
    .digest('hex');
  return {
    operation: request.operation,
    url,
    method,
    body,
    scopes: scopes.map(scope),
    services: googleOperationServices(request.operation, method !== 'GET'),
    acknowledge: false,
    payload: undefined as string | undefined,
    contentType: undefined as string | undefined,
    response: 'json' as 'json' | 'text',
    timeoutMs: undefined as number | undefined,
    maxResponseBytes,
    preflight: undefined as { url: string; contentHash: string; deleteFiles: string[] } | undefined,
    write: method !== 'GET',
    digest,
    preview: JSON.stringify(request),
  };
}
