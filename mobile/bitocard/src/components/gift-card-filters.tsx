import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Chip, Field, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import type { CatalogueFilters } from '@/lib/products';

type Facet = { code: string; name: string; products: number };
type Facets = { object: 'gift_card_facets'; categories: Facet[]; redemption_channels: Facet[] };
type Country = { code: string; name: string };

const sorts: { key: NonNullable<CatalogueFilters['sort']> | 'popular'; label: string }[] = [
  { key: 'popular', label: 'Most popular' },
  { key: 'name', label: 'Name' },
  { key: 'new', label: 'Newest' },
  { key: 'rating', label: 'Highest rated' },
];

/** The facets and card countries of the customer's market, as bitocard.com's gift card page reads them. */
export function useGiftCardFacets(market: string) {
  const facets = useQuery({ queryKey: ['gift-card-facets', market], queryFn: () => api<Facets>(`/v1/store/gift-card-facets?market=${market}`), staleTime: 10 * 60_000 });
  const countries = useQuery({ queryKey: ['gift-card-countries', market], queryFn: () => api<{ data: Country[] }>(`/v1/store/gift-card-countries?market=${market}`), staleTime: 10 * 60_000 });
  return { facets: facets.data, countries: countries.data?.data ?? [] };
}

/** Words for one filter, for the chips under the search (each removable). */
export function filterLabels(filters: CatalogueFilters, facets: Facets | undefined, countries: Country[]) {
  const labels: { key: keyof CatalogueFilters; label: string }[] = [];
  if (filters.gift_category) labels.push({ key: 'gift_category', label: facets?.categories.find(item => item.code === filters.gift_category)?.name ?? filters.gift_category });
  if (filters.country) labels.push({ key: 'country', label: filters.country === 'global' ? 'Usable anywhere' : (countries.find(item => item.code.toLowerCase() === filters.country)?.name ?? filters.country.toUpperCase()) });
  if (filters.redeemable) labels.push({ key: 'redeemable', label: facets?.redemption_channels.find(item => item.code === filters.redeemable)?.name ?? filters.redeemable });
  if (filters.rating_min) labels.push({ key: 'rating_min', label: `${filters.rating_min}+ stars` });
  if (filters.sort) labels.push({ key: 'sort', label: sorts.find(item => item.key === filters.sort)?.label ?? filters.sort });
  return labels;
}

/**
 * The gift cards' filters, pulled up from the bottom: the order, the kind of card, the card's country (or usable
 * anywhere), how it is redeemed and its least rating. Nothing changes until Show results; Clear all starts again.
 */
export function GiftCardFilters({ visible, value, market, onClose, onApply }: { visible: boolean; value: CatalogueFilters; market: string; onClose: () => void; onApply: (filters: CatalogueFilters) => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close filters" style={styles.scrim} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: theme.background, paddingBottom: 16 + insets.bottom }]}>
        {/* Mounted only while open, so it starts from what is applied each time. */}
        {visible ? <Body value={value} market={market} onClose={onClose} onApply={onApply} /> : null}
      </View>
    </Modal>
  );
}

function Body({ value, market, onClose, onApply }: { value: CatalogueFilters; market: string; onClose: () => void; onApply: (filters: CatalogueFilters) => void }) {
  const theme = useTheme();
  const { facets, countries } = useGiftCardFacets(market);
  const [draft, setDraft] = useState<CatalogueFilters>(value);
  const [find, setFind] = useState('');
  const set = (change: Partial<CatalogueFilters>) => setDraft(current => ({ ...current, ...change }));
  const words = find.trim().toLowerCase();
  const shownCountries = useMemo(() => (words ? countries.filter(item => item.name.toLowerCase().includes(words) || item.code.toLowerCase() === words) : countries), [countries, words]);

  return (
    <>
      <View style={styles.handle}>
        <View style={[styles.grip, { backgroundColor: theme.line }]} />
      </View>
      <View style={styles.header}>
        <T kind="heading" accessibilityRole="header" style={{ flex: 1 }}>
          Filter gift cards
        </T>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={onClose}>
          <X size={24} color={theme.text} />
        </Pressable>
      </View>
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Section title="Sort by">
          {sorts.map(item => (
            <Chip key={item.key} label={item.label} selected={(draft.sort ?? 'popular') === item.key} onPress={() => set({ sort: item.key === 'popular' ? undefined : item.key })} />
          ))}
        </Section>
        <Section title="Kind of card">
          <Chip label="All gift cards" selected={!draft.gift_category} onPress={() => set({ gift_category: undefined })} />
          {(facets?.categories ?? [])
            .filter(item => item.products > 0)
            .map(item => (
              <Chip key={item.code} label={item.name} selected={draft.gift_category === item.code} onPress={() => set({ gift_category: item.code })} />
            ))}
        </Section>
        <Section title="Redeemable">
          <Chip label="Any way" selected={!draft.redeemable} onPress={() => set({ redeemable: undefined })} />
          {(facets?.redemption_channels ?? [])
            .filter(item => item.products > 0)
            .map(item => (
              <Chip key={item.code} label={item.name} selected={draft.redeemable === item.code} onPress={() => set({ redeemable: item.code })} />
            ))}
        </Section>
        <Section title="Rating">
          <Chip label="Any rating" selected={!draft.rating_min} onPress={() => set({ rating_min: undefined })} />
          {[4, 3, 2, 1].map(stars => (
            <Chip key={stars} label={`${stars}+ stars`} selected={draft.rating_min === stars} onPress={() => set({ rating_min: stars })} />
          ))}
        </Section>
        <View style={{ gap: 10 }}>
          <T kind="label" accessibilityRole="header">
            Card&apos;s country
          </T>
          <View style={styles.chips}>
            <Chip label="All countries" selected={!draft.country} onPress={() => set({ country: undefined })} />
            <Chip label="Usable anywhere" selected={draft.country === 'global'} onPress={() => set({ country: 'global' })} />
            {draft.country && draft.country !== 'global' ? <Chip label={countries.find(item => item.code.toLowerCase() === draft.country)?.name ?? draft.country.toUpperCase()} selected onPress={() => set({ country: undefined })} /> : null}
          </View>
          <Field label="Find a country" value={find} onChangeText={setFind} placeholder="United States, United Kingdom…" autoCorrect={false} />
          {words ? (
            <View style={styles.chips}>
              {shownCountries.slice(0, 24).map(item => (
                <Chip key={item.code} label={item.name} selected={draft.country === item.code.toLowerCase()} onPress={() => set({ country: item.code.toLowerCase() })} />
              ))}
              {shownCountries.length === 0 ? <T muted>No country matches.</T> : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
      <View style={styles.footer}>
        <View style={{ flex: 1 }}>
          <Button kind="secondary" label="Clear all" icon={null} onPress={() => setDraft({})} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Show results" icon={null} onPress={() => onApply(draft)} />
        </View>
      </View>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <T kind="label" accessibilityRole="header">
        {title}
      </T>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  handle: { alignItems: 'center', paddingBottom: 4 },
  grip: { width: 40, height: 5, borderRadius: 3 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 10 },
  body: { paddingHorizontal: 20, paddingBottom: 16, gap: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  footer: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 12 },
});
