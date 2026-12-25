import { useMemo, useState } from 'react';
import { FlatList, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';

type Key = 'mcap' | 'pe' | 'roe' | 'roce' | 'de' | 'growth';
type Stock = { name: string } & Record<Key, number | null>;

const METRICS: { key: Key; label: string; match: RegExp; lowerIsBetter?: boolean; weight: number; limit: string }[] = [
  { key: 'mcap', label: 'Market cap (₹ Cr)', match: /mar(ket)?\s*cap/i, weight: 0, limit: '1000' },
  { key: 'pe', label: 'P/E', match: /^p\/e$|price to earning/i, lowerIsBetter: true, weight: 20, limit: '30' },
  { key: 'roe', label: 'ROE %', match: /^roe|return on equity/i, weight: 25, limit: '15' },
  { key: 'roce', label: 'ROCE %', match: /^roce|return on capital/i, weight: 25, limit: '15' },
  { key: 'de', label: 'Debt/Equity', match: /debt.*(eq)/i, lowerIsBetter: true, weight: 15, limit: '0.5' },
  { key: 'growth', label: 'Sales growth %', match: /sales (growth|var)/i, weight: 15, limit: '10' },
];

// Invented companies, only for trying the app
const SAMPLE = `Name,Market Capitalization,P/E,ROE,ROCE,Debt to equity,Sales growth 5Years
Sample Infotech,52000,24,28,34,0.05,14
Sample Pharma,18000,29,18,21,0.3,12
Sample Steel,34000,9,16,17,0.9,11
Sample Foods,7600,55,42,50,0.1,9
Sample Auto Parts,2400,18,19,23,0.4,17
Sample Power,12000,14,11,10,1.8,6`;

function splitLine(line: string): string[] {
  const out: string[] = [];
  let cell = '', quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) { out.push(cell); cell = ''; }
    else cell += ch;
  }
  out.push(cell);
  return out.map(c => c.trim());
}

function parse(csv: string): Stock[] {
  const [head, ...rows] = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  const cols = splitLine(head ?? '');
  const nameAt = cols.findIndex(c => /^name$/i.test(c));
  const missing = METRICS.filter(m => !cols.some(c => m.match.test(c))).map(m => m.label);
  if (nameAt < 0) missing.unshift('Name');
  if (missing.length) throw new Error(`Add these columns to your CSV: ${missing.join(', ')}`);
  return rows.map(row => {
    const cells = splitLine(row);
    const stock = { name: cells[nameAt] } as Stock;
    for (const m of METRICS) {
      const raw = (cells[cols.findIndex(c => m.match.test(c))] ?? '').replace(/,/g, '');
      stock[m.key] = raw === '' || isNaN(Number(raw)) ? null : Number(raw);
    }
    return stock;
  });
}

// Filter, then score 0-100 by rank among the stocks that passed
function screen(stocks: Stock[], limits: Record<Key, string>) {
  const passed = stocks.filter(s => METRICS.every(m => {
    const text = limits[m.key].trim();
    if (!text) return true; // blank box = filter off
    const v = s[m.key];
    if (v === null || (m.key === 'pe' && v <= 0)) return false;
    return m.lowerIsBetter ? v <= Number(text) : v >= Number(text);
  }));
  return passed.map(s => {
    let score = 0;
    for (const m of METRICS) {
      const v = s[m.key];
      if (!m.weight || v === null || (m.key === 'pe' && v <= 0)) continue;
      const beaten = passed.filter(o => {
        const x = o[m.key];
        if (o === s) return false;
        if (x === null || (m.key === 'pe' && x <= 0)) return true;
        return m.lowerIsBetter ? v < x : v > x;
      }).length;
      score += m.weight * (passed.length > 1 ? beaten / (passed.length - 1) : 1);
    }
    return { ...s, score: Math.round(score) };
  }).sort((a, b) => b.score - a.score);
}

export default function App() {
  const [stocks, setStocks] = useState<Stock[]>(() => parse(SAMPLE));
  const [source, setSource] = useState('Sample data (invented companies)');
  const [error, setError] = useState('');
  const [limits, setLimits] = useState(
    () => Object.fromEntries(METRICS.map(m => [m.key, m.limit])) as Record<Key, string>,
  );
  const results = useMemo(() => screen(stocks, limits), [stocks, limits]);

  async function importCsv() {
    try {
      const pick = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (pick.canceled) return;
      const file = pick.assets[0];
      setStocks(parse(await (await fetch(file.uri)).text()));
      setSource(file.name);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  }

  const header = (
    <View>
      <Text style={s.title}>Stock screener</Text>
      <Text style={s.muted}>{source}</Text>
      <Pressable style={s.button} onPress={importCsv} accessibilityRole="button">
        <Text style={s.buttonText}>Import CSV</Text>
      </Pressable>
      {!!error && <Text style={s.error}>{error}</Text>}
      <View style={s.grid}>
        {METRICS.map(m => (
          <View key={m.key} style={s.field}>
            <Text style={s.muted}>{m.lowerIsBetter ? 'Max' : 'Min'} {m.label}</Text>
            <TextInput
              style={s.input}
              keyboardType="numeric"
              value={limits[m.key]}
              placeholder="Off"
              onChangeText={t => setLimits(prev => ({ ...prev, [m.key]: t }))}
            />
          </View>
        ))}
      </View>
      <Text style={s.count}>{results.length} of {stocks.length} stocks pass</Text>
    </View>
  );

  return (
    <SafeAreaView style={s.screen}>
      <StatusBar barStyle="dark-content" />
      <FlatList
        data={results}
        keyExtractor={(item, i) => item.name + i}
        ListHeaderComponent={header}
        ListEmptyComponent={<Text style={s.muted}>No stock passes. Loosen or clear a filter.</Text>}
        contentContainerStyle={s.content}
        renderItem={({ item, index }) => (
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{index + 1}. {item.name}</Text>
              <Text style={s.muted}>
                P/E {item.pe ?? '–'}, ROE {item.roe ?? '–'}%, ROCE {item.roce ?? '–'}%, D/E {item.de ?? '–'}
              </Text>
            </View>
            <Text style={s.score}>{item.score}</Text>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F5F8F7', paddingTop: StatusBar.currentHeight ?? 0 },
  content: { padding: 16 },
  title: { fontSize: 28, fontWeight: '700', color: '#10302B' },
  muted: { fontSize: 13, color: '#536965' },
  button: { backgroundColor: '#0B6B5A', borderRadius: 6, padding: 12, alignItems: 'center', marginVertical: 12 },
  buttonText: { color: '#FFFFFF', fontWeight: '600' },
  error: { color: '#A3261B', marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  field: { width: '48%', marginBottom: 10 },
  input: { borderBottomWidth: 1, borderColor: '#0B6B5A', paddingVertical: 4, fontSize: 18, color: '#10302B' },
  count: { fontWeight: '600', color: '#10302B', marginVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderTopWidth: 1, borderColor: '#D5E0DD' },
  name: { fontSize: 16, fontWeight: '600', color: '#10302B' },
  score: { fontSize: 24, fontWeight: '700', color: '#0B6B5A', marginLeft: 12 },
});
