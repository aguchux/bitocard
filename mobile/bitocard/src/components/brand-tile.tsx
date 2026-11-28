import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { inter, T } from '@/components/ui';
import { siteUrl } from '@/lib/config';
import type { StoreBrand } from '@/lib/types';

/**
 * A brand's logo on a white tile over its colour, or its initials on its colour when there is no logo or it fails to
 * load. Drawn with expo-image: BitoCard's bundled brand logos are SVG files, which React Native's own Image cannot draw.
 */
export function BrandTile({ brand, logo, size = 44 }: { brand: StoreBrand; logo?: string | null; size?: number }) {
  const color = brand.color ?? '#070f4c';
  const url = logo ?? brand.logo_url;
  const [failed, setFailed] = useState<string | null>(null);
  const showLogo = Boolean(url) && failed !== url;
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: size * 0.28, backgroundColor: color }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {showLogo ? (
        <View style={[styles.inner, { borderRadius: size * 0.2 }]}>
          <Image testID="brand-logo" source={{ uri: url! }} style={{ width: size * 0.62, height: size * 0.62 }} contentFit="contain" recyclingKey={url!} onError={() => setFailed(url!)} />
        </View>
      ) : (
        <T color="#ffffff" style={{ fontFamily: inter.extrabold, fontSize: size * 0.34 }}>
          {brand.initials}
        </T>
      )}
    </View>
  );
}

/**
 * A gift card's art (600 × 374, as bitocard.com shows it), or the brand's tile on its colour while there is none or it
 * fails to load. Fills the width it is given.
 */
export function CardArt({ brand, logo, radius = 14 }: { brand: StoreBrand; logo?: string | null; radius?: number }) {
  const art = brand.image_url ?? null;
  const [failed, setFailed] = useState<string | null>(null);
  const color = brand.color ?? '#070f4c';
  return (
    <View style={[styles.art, { borderRadius: radius, backgroundColor: color }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {art && failed !== art ? (
        <Image testID="card-art" source={{ uri: art }} style={StyleSheet.absoluteFill} contentFit="cover" recyclingKey={art} transition={150} onError={() => setFailed(art)} />
      ) : (
        <BrandTile brand={brand} logo={logo} size={48} />
      )}
    </View>
  );
}

/** The registry's file names for networks whose product slug differs (bitocard.com's /brand-icons/<entry>.svg). */
const iconFiles: Record<string, string> = { airteltigo: 'airtel-tigo', telecel: 'telecel-vodafone', etisalat: '9mobile' };
const networkColours: Record<string, string> = { mtn: '#FFCC00', airtel: '#E40000', glo: '#50B651', '9mobile': '#006F3A', safaricom: '#4CAF50', telkom: '#0062A1', telecel: '#E60000', airteltigo: '#EE3124' };

/** A mobile network as a brand to draw (the airtime exchange's networks carry only their slug and name). */
export function networkBrand(slug: string, name: string): StoreBrand {
  return { slug, name, logo_url: `${siteUrl.replace(/\/+$/, '')}/brand-icons/${iconFiles[slug] ?? slug}.svg`, color: networkColours[slug] ?? null, initials: name.slice(0, 2).toUpperCase() };
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  inner: { backgroundColor: '#ffffff', width: '84%', height: '84%', alignItems: 'center', justifyContent: 'center' },
  art: { width: '100%', aspectRatio: 600 / 374, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
