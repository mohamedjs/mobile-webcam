// Just enough XML property list for usbmuxd and lockdownd: both only exchange
// dictionaries of strings, numbers, booleans and arrays.

export type Plist = string | number | boolean | Plist[] | { [key: string]: Plist };

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescape = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&');

function element(v: Plist): string {
  if (typeof v === 'string') return `<string>${escape(v)}</string>`;
  if (typeof v === 'number') return `<integer>${v}</integer>`;
  if (typeof v === 'boolean') return v ? '<true/>' : '<false/>';
  if (Array.isArray(v)) return `<array>${v.map(element).join('')}</array>`;
  return `<dict>${Object.entries(v).map(([k, x]) => `<key>${escape(k)}</key>${element(x)}`).join('')}</dict>`;
}

export function encodePlist(v: Plist): Buffer {
  return Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    + `<plist version="1.0">${element(v)}</plist>\n`,
  );
}

export function decodePlist(data: Buffer): Plist {
  const xml = data.toString('utf8');
  const tag = /<(\/?)(dict|array|key|string|integer|real|data|date|true|false)\s*(\/?)>/g;
  let token: RegExpExecArray | null;
  const next = () => { token = tag.exec(xml); return token; };

  const text = (name: string): string => {
    if (token![3]) return ''; // <string/>
    const from = tag.lastIndex;
    const end = xml.indexOf(`</${name}>`, from);
    if (end < 0) throw new Error('plist: unterminated element');
    tag.lastIndex = end + name.length + 3;
    return unescape(xml.slice(from, end));
  };

  const value = (): Plist => {
    if (!token || token[1]) throw new Error('plist: unexpected end');
    const name = token[2]!;
    if (name === 'true' || name === 'false') return name === 'true';
    if (name === 'integer' || name === 'real') return Number(text(name));
    if (name === 'array') {
      const list: Plist[] = [];
      if (token[3]) return list;
      while (next() && !token![1]) list.push(value());
      return list;
    }
    if (name === 'dict') {
      const dict: { [key: string]: Plist } = Object.create(null) as { [key: string]: Plist };
      if (token[3]) return dict;
      while (next() && !token![1]) {
        const key = text('key');
        next();
        dict[key] = value();
      }
      return dict;
    }
    return text(name);
  };

  next();
  return value();
}
