/**
 * Starter catalogues (0.7): "What do you sell?" on the first run. One tap puts a small, realistic catalogue on
 * the till (categories, prices, a few sizes and favourites). Every item and category it adds is marked `sample`,
 * so "Remove sample items" takes them all away again in one tap; an item the owner edits stops being a sample.
 *
 * Item and category names are sample data in English (the owner renames or removes them); the shop types and
 * every other word go through the string table.
 */
import { cleanName, type ItemColour, type QuickItem, type Variant } from './cart.js';
import type { Category } from './catalogue.js';
import { isFiat, type Currency } from './money.js';
import { t } from './i18n.js';

export type ShopKind = 'cafe' | 'bakery' | 'market' | 'barber' | 'bar' | 'retail';
export const SHOP_KINDS: readonly ShopKind[] = ['cafe', 'bakery', 'market', 'barber', 'bar', 'retail'];

/** [name, colour] */
type C = [string, ItemColour];
/** [name, price in cents, category index, favourite, sizes [name, cents][]] */
type I = [string, number, number, boolean?, [string, number][]?];

const DATA: Record<ShopKind, { cats: C[]; items: I[] }> = {
  cafe: {
    cats: [['Coffee', 'yellow'], ['Tea & more', 'green'], ['Bakery', 'red'], ['Food', 'blue']], // i18n-ignore
    items: [
      ['Espresso', 300, 0, true], ['Americano', 350, 0], ['Flat white', 450, 0, true], ['Latte', 425, 0, true, [['Small', 425], ['Large', 525]]], // i18n-ignore
      ['Cappuccino', 450, 0, true], ['Tea', 300, 1, true], ['Hot chocolate', 425, 1], ['Orange juice', 400, 1], // i18n-ignore
      ['Croissant', 375, 2, true], ['Muffin', 350, 2, true], ['Cookie', 225, 2], ['Sandwich', 795, 3, true], ['Soup of the day', 650, 3], // i18n-ignore
    ],
  },
  bakery: {
    cats: [['Bread', 'yellow'], ['Pastries', 'red'], ['Cakes', 'purple'], ['Drinks', 'green']], // i18n-ignore
    items: [
      ['Sourdough loaf', 650, 0, true], ['Baguette', 350, 0, true], ['Rye bread', 550, 0], ['Bread rolls (6)', 400, 0], // i18n-ignore
      ['Croissant', 325, 1, true], ['Pain au chocolat', 375, 1, true], ['Cinnamon bun', 395, 1, true], ['Danish', 375, 1], // i18n-ignore
      ['Slice of cake', 450, 2, true], ['Whole cake', 3200, 2], ['Cupcake', 300, 2], ['Coffee', 300, 3, true], ['Tea', 250, 3], // i18n-ignore
    ],
  },
  market: {
    cats: [['Fruit', 'green'], ['Vegetables', 'yellow'], ['Other', 'grey']], // i18n-ignore
    items: [
      ['Apples (1 kg)', 400, 0, true], ['Bananas (bunch)', 250, 0, true], ['Berries (punnet)', 500, 0, true], ['Oranges (1 kg)', 450, 0], // i18n-ignore
      ['Tomatoes (1 kg)', 500, 1, true], ['Potatoes (2 kg)', 400, 1, true], ['Lettuce', 200, 1], ['Carrots (1 kg)', 300, 1], ['Onions (1 kg)', 300, 1], // i18n-ignore
      ['Eggs (dozen)', 600, 2, true], ['Honey (jar)', 900, 2], ['Flowers', 1000, 2, true], ['Bag', 50, 2], // i18n-ignore
    ],
  },
  barber: {
    cats: [['Cuts', 'blue'], ['Beard', 'yellow'], ['Products', 'grey']], // i18n-ignore
    items: [
      ['Haircut', 3000, 0, true], ['Skin fade', 3500, 0, true], ['Buzz cut', 2000, 0, true], ['Kids cut', 2000, 0, true], ['Wash & style', 2500, 0], // i18n-ignore
      ['Beard trim', 1500, 1, true], ['Hot towel shave', 3000, 1, true], ['Cut & beard', 4000, 1, true], // i18n-ignore
      ['Hair wax', 1800, 2], ['Beard oil', 2000, 2], ['Shampoo', 1500, 2], // i18n-ignore
    ],
  },
  bar: {
    cats: [['Beer', 'yellow'], ['Wine', 'red'], ['Spirits', 'purple'], ['Soft drinks', 'green'], ['Snacks', 'grey']], // i18n-ignore
    items: [
      ['Draught beer', 600, 0, true, [['Half', 400], ['Pint', 600]]], ['Bottled beer', 550, 0, true], ['Cider', 600, 0], // i18n-ignore
      ['House wine', 700, 1, true, [['Glass', 700], ['Bottle', 2600]]], ['Prosecco', 800, 1], // i18n-ignore
      ['Gin & tonic', 900, 2, true], ['Whisky', 800, 2], ['Cocktail', 1100, 2, true], // i18n-ignore
      ['Cola', 300, 3, true], ['Sparkling water', 250, 3], ['Crisps', 200, 4], ['Nuts', 300, 4], // i18n-ignore
    ],
  },
  retail: {
    cats: [['Popular', 'blue'], ['Gifts', 'purple'], ['Other', 'grey']], // i18n-ignore
    items: [
      ['T-shirt', 2000, 0, true, [['S', 2000], ['M', 2000], ['L', 2000], ['XL', 2200]]], ['Mug', 1200, 0, true], ['Tote bag', 1500, 0, true], ['Sticker', 300, 0, true], // i18n-ignore
      ['Postcard', 200, 1], ['Gift card', 2500, 1, true], ['Poster', 1800, 1], ['Keyring', 600, 1], // i18n-ignore
      ['Gift wrap', 300, 2], ['Delivery', 500, 2], // i18n-ignore
    ],
  },
};

/** Prices: cents in a fiat shop; in a DOGE-only shop one cent becomes 0.1 DOGE (a $3.00 coffee is 30 DOGE). */
function price(cents: number, c: Currency): string {
  return (isFiat(c) ? BigInt(cents) : BigInt(cents) * 10_000_000n).toString();
}

/** A few item names, for the card that offers the catalogue. */
export function starterPreview(kind: ShopKind, n = 4): string[] {
  return DATA[kind].items.slice(0, n).map((i) => i[0]);
}

/** How many items a starter catalogue has. */
export function starterSize(kind: ShopKind): number {
  return DATA[kind].items.length;
}

/**
 * The starter catalogue for `kind` in `currency`, every item and category marked `sample`. `stamp` keeps the
 * ids unique if the owner adds a second starter later.
 */
export function starterCatalogue(kind: ShopKind, currency: Currency, stamp: string): { categories: Category[]; items: QuickItem[] } {
  const d = DATA[kind];
  const categories: Category[] = d.cats.map(([name, colour], i) => ({ id: `s${stamp}c${i}`, name: cleanName(name, 24), colour, sample: true }));
  const items: QuickItem[] = d.items.map(([name, cents, cat, fav, sizes], i) => {
    const it: QuickItem = { id: `s${stamp}i${i}`, name: cleanName(name), price: price(cents, currency), currency, colour: '', category: (categories[cat] as Category).id, sample: true };
    if (fav) it.favourite = true;
    if (sizes) it.variants = sizes.map(([n, c], j): Variant => ({ id: 'v' + j, name: cleanName(n, 24), price: price(c, currency) }));
    return it;
  });
  return { categories, items };
}

/** The catalogue without its sample items, and without sample categories nothing is left in. */
export function withoutSamples(items: readonly QuickItem[], categories: readonly Category[]): { items: QuickItem[]; categories: Category[]; removed: number } {
  const keep = items.filter((i) => !i.sample);
  const used = new Set(keep.map((i) => i.category).filter(Boolean));
  return { items: keep, categories: categories.filter((c) => !c.sample || used.has(c.id)), removed: items.length - keep.length };
}

export function sampleCount(items: readonly QuickItem[]): number {
  let n = 0;
  for (const i of items) if (i.sample) n++;
  return n;
}

/** The shop type's name on its card. */
export function kindLabel(k: ShopKind): string {
  switch (k) {
    case 'cafe':
      return t('start.cafe');
    case 'bakery':
      return t('start.bakery');
    case 'market':
      return t('start.market');
    case 'barber':
      return t('start.barber');
    case 'bar':
      return t('start.bar');
    default:
      return t('start.retail');
  }
}
