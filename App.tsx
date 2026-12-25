import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';

type Tech = { price: number; change: number; rsi: number; upper: number; upperBefore: number; mid: number; s20: number; s50: number; s200: number; high: number; low: number; recent: number[]; date: string };
type Stock = { symbol: string; name: string };
type Fii = { prev: string; last: string };

const get = async (url: string) => {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Data service error (${res.status}). Try again.`);
  return res.json();
};
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sma = (c: number[], n: number) => avg(c.slice(-n));
const upperBand = (c: number[]) => {
  const w = c.slice(-20), m = avg(w);
  return m + 2 * Math.sqrt(avg(w.map(v => (v - m) ** 2)));
};
function rsi14(c: number[]) {
  let up = 0, down = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], n = Math.min(i, 14);
    up += (Math.max(d, 0) - up) / n;
    down += (Math.max(-d, 0) - down) / n;
  }
  return down === 0 ? 100 : 100 - 100 / (1 + up / down);
}

async function search(q: string): Promise<Stock[]> {
  const data = await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=20&newsCount=0`);
  return (data.quotes as any[]).filter(x => /\.(NS|BO)$/.test(x.symbol ?? ''))
    .map(x => ({ symbol: x.symbol, name: x.longname ?? x.shortname ?? x.symbol }));
}

async function load(symbol: string): Promise<Tech> {
  const data = (await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d`)).chart.result[0];
  const rows = (data.indicators.quote[0].close as (number | null)[])
    .map((close, i) => ({ close, time: data.timestamp[i] as number }))
    .filter((r): r is { close: number; time: number } => r.close !== null);
  if (rows.length < 200) throw new Error('This stock has less than 200 days of history.');
  const c = rows.map(r => r.close), price = c[c.length - 1], year = c.slice(-250);
  return {
    price, change: (price / c[c.length - 2] - 1) * 100, rsi: rsi14(c),
    upper: upperBand(c), upperBefore: upperBand(c.slice(0, -5)), mid: sma(c, 20),
    s20: sma(c, 20), s50: sma(c, 50), s200: sma(c, 200),
    high: Math.max(...year), low: Math.min(...year), recent: c.slice(-40),
    date: new Date(rows[rows.length - 1].time * 1000).toDateString(),
  };
}

function analyse(t: Tech, f: Fii) {
  const known = f.prev !== '' && f.last !== '' && !isNaN(+f.prev) && !isNaN(+f.last);
  const checks = [
    { label: 'RSI between 60 and 80', ok: t.rsi > 60 && t.rsi < 80,
      note: `RSI is ${t.rsi.toFixed(1)}. ${t.rsi >= 80 ? 'The stock looks overbought.' : t.rsi > 60 ? 'Momentum is strong.' : t.rsi > 40 ? 'Momentum is neutral.' : 'Momentum is weak.'}` },
    { label: 'Upper Bollinger band rising', ok: t.upper > t.upperBefore && t.price > t.mid,
      note: `Upper band moved from ₹${t.upperBefore.toFixed(0)} to ₹${t.upper.toFixed(0)}. Price is ${t.price > t.mid ? 'above' : 'below'} the middle band.` },
    { label: '20 and 50 DMA above 200 DMA', ok: t.s20 > t.s200 && t.s50 > t.s200,
      note: `20 DMA ₹${t.s20.toFixed(0)}, 50 DMA ₹${t.s50.toFixed(0)}, 200 DMA ₹${t.s200.toFixed(0)}.` },
    { label: 'FII holding increased', ok: known && +f.last > +f.prev,
      note: known ? `FII holding went from ${f.prev}% to ${f.last}%.` : 'Not checked. Enter both figures below.' },
  ];
  const score = checks.filter(c => c.ok).length;
  const verdict = score === 4 ? 'Meets your screen' : score >= 2 ? 'Partly meets your screen' : 'Does not meet your screen';
  const color = score === 4 ? '#117A4C' : score >= 2 ? '#A86B00' : '#B42318';
  const range = `It trades ${((1 - t.price / t.high) * 100).toFixed(1)}% below its 1-year high of ₹${t.high.toFixed(0)} and ${((t.price / t.low - 1) * 100).toFixed(1)}% above its low of ₹${t.low.toFixed(0)}.`;
  return { checks, score, verdict, color, range };
}

const code = (symbol: string) => symbol.split('.')[0];
const exchange = (symbol: string) => symbol.endsWith('.BO') ? 'BSE' : 'NSE';

export default function App() {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Stock[]>([]);
  const [seen, setSeen] = useState<(Stock & { t: Tech })[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [fii, setFii] = useState<Record<string, Fii>>({ PARADEEP: { prev: '5.10', last: '4.79' } });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (!open) return false; setOpen(null); return true; });
    return () => sub.remove();
  }, [open]);

  async function run(job: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await job(); } catch (e) { setMessage(e instanceof Error ? e.message : 'Something went wrong.'); }
    setBusy(false);
  }
  const find = () => run(async () => {
    const found = await search(query.trim());
    setMatches(found);
    if (!found.length) setMessage('No NSE or BSE stock found. Try the company name or symbol.');
  });
  const pick = (stock: Stock) => run(async () => {
    const t = await load(stock.symbol);
    setSeen(p => [{ ...stock, t }, ...p.filter(x => x.symbol !== stock.symbol)]);
    setMatches([]); setQuery(''); setOpen(stock.symbol);
  });

  const stock = seen.find(x => x.symbol === open);
  const f = (open && fii[code(open)]) || { prev: '', last: '' };
  const a = stock && analyse(stock.t, f);

  const row = (item: Stock, right?: { text: string; color: string }) => (
    <Pressable key={item.symbol} style={[s.card, s.line]} onPress={() => pick(item)} disabled={busy}>
      <View style={{ flex: 1 }}>
        <Text style={s.strong}>{code(item.symbol)} ({exchange(item.symbol)})</Text>
        <Text style={s.muted} numberOfLines={1}>{item.name}</Text>
      </View>
      <Text style={[s.strong, { color: right?.color ?? '#1D4ED8' }]}>{right?.text ?? 'Analyse'}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={s.screen}>
      <StatusBar barStyle="light-content" backgroundColor="#0F1E36" />
      <View style={s.head}>
        {stock ? (
          <Pressable onPress={() => setOpen(null)} hitSlop={12}><Text style={s.back}>‹ Back to search</Text></Pressable>
        ) : null}
        <Text style={s.title}>{stock ? `${code(stock.symbol)} (${exchange(stock.symbol)})` : 'Stock analyser'}</Text>
        {stock ? <Text style={s.sub}>{stock.name}</Text> : (
          <View style={s.line}>
            <TextInput style={s.search} value={query} onChangeText={setQuery} onSubmitEditing={find}
              returnKeyType="search" placeholder="Company name or symbol" placeholderTextColor="#667085" />
            <Pressable style={s.button} onPress={find} disabled={busy || !query.trim()}>
              <Text style={s.strong}>Search</Text>
            </Pressable>
          </View>
        )}
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        {busy && <ActivityIndicator color="#1D4ED8" />}
        {!!message && <Text style={s.error}>{message}</Text>}

        {!stock && (
          <>
            {matches.map(m => row(m))}
            {!matches.length && seen.length > 0 && <Text style={s.section}>Recently analysed</Text>}
            {!matches.length && [...seen].sort((x, y) => analyse(y.t, fii[code(y.symbol)] ?? { prev: '', last: '' }).score - analyse(x.t, fii[code(x.symbol)] ?? { prev: '', last: '' }).score)
              .map(x => { const r = analyse(x.t, fii[code(x.symbol)] ?? { prev: '', last: '' }); return row(x, { text: `${r.score} of 4`, color: r.color }); })}
            {!matches.length && !seen.length && <Text style={s.muted}>Search for a stock to check it against your four conditions.</Text>}
          </>
        )}

        {stock && a && (
          <>
            <View style={s.card}>
              <Text style={s.price}>₹{stock.t.price.toFixed(2)}</Text>
              <Text style={{ color: stock.t.change >= 0 ? '#117A4C' : '#B42318' }}>
                {stock.t.change >= 0 ? '+' : ''}{stock.t.change.toFixed(2)}% on {stock.t.date}
              </Text>
              <View style={s.chart}>
                {stock.t.recent.map((v, i) => {
                  const min = Math.min(...stock.t.recent), span = Math.max(...stock.t.recent) - min || 1;
                  return <View key={i} style={{ flex: 1, height: 8 + ((v - min) / span) * 60, backgroundColor: '#93B4F5' }} />;
                })}
              </View>
              <Text style={s.muted}>Last 40 trading days</Text>
            </View>
            <View style={[s.card, { borderLeftWidth: 6, borderLeftColor: a.color }]}>
              <Text style={[s.verdict, { color: a.color }]}>{a.verdict}</Text>
              <Text style={s.muted}>{a.score} of 4 conditions met. {a.range}</Text>
            </View>
            <View style={s.card}>
              {a.checks.map(c => (
                <View key={c.label} style={{ marginBottom: 12 }}>
                  <Text style={[s.strong, { color: c.ok ? '#117A4C' : '#B42318' }]}>{c.ok ? '✓' : '✗'} {c.label}</Text>
                  <Text style={s.muted}>{c.note}</Text>
                </View>
              ))}
              <View style={s.line}>
                {(['prev', 'last'] as const).map(k => (
                  <TextInput key={k} style={s.fii} keyboardType="numeric" value={f[k]} placeholderTextColor="#667085"
                    placeholder={k === 'prev' ? 'Earlier FII %' : 'Latest FII %'}
                    onChangeText={v => setFii(p => ({ ...p, [code(stock.symbol)]: { ...f, [k]: v } }))} />
                ))}
              </View>
            </View>
            <Text style={s.muted}>Based on price indicators and the FII figures you enter. Not investment advice.</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F2F4F7' },
  head: { backgroundColor: '#0F1E36', padding: 16, paddingTop: (StatusBar.currentHeight ?? 0) + 12, gap: 8 },
  back: { color: '#A9C1F5', fontSize: 15 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '700' },
  sub: { color: '#C3CCDB' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  search: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 8, padding: 11, color: '#101828' },
  button: { backgroundColor: '#FFFFFF', borderRadius: 8, padding: 13 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 14, marginBottom: 10 },
  strong: { fontSize: 15, fontWeight: '700', color: '#101828' },
  muted: { fontSize: 13, color: '#667085', lineHeight: 19 },
  section: { fontSize: 15, fontWeight: '700', color: '#101828', marginBottom: 10 },
  error: { color: '#B42318', marginBottom: 10 },
  price: { fontSize: 30, fontWeight: '700', color: '#101828' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 72, marginTop: 14, marginBottom: 6 },
  verdict: { fontSize: 19, fontWeight: '700', marginBottom: 4 },
  fii: { flex: 1, borderWidth: 1, borderColor: '#D0D5DD', borderRadius: 8, padding: 9, color: '#101828' },
});
