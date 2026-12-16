import { hashString, Rng } from './rng';
import { Livery } from './types';

const FIRST = ['Cody', 'Mason', 'Tyler', 'Garrett', 'Dalton', 'Wyatt', 'Brock', 'Trent', 'Colby', 'Jared', 'Landen', 'Reid', 'Silas', 'Grady', 'Hollis', 'Easton', 'Bryson', 'Kellan', 'Rhett', 'Dawson', 'Tanner', 'Cale', 'Jace', 'Weston', 'Ellis', 'Nolan', 'Bennett', 'Corbin', 'Darian', 'Emmett', 'Fletcher', 'Harlan', 'Ivan', 'Jett', 'Kody', 'Lane', 'Marlon', 'Nash', 'Orrin', 'Pierce', 'Quinn', 'Ridley', 'Sawyer', 'Tate', 'Ulysses', 'Vance', 'Waylon', 'Zane', 'Avery', 'Brynn', 'Callie', 'Dana', 'Emery', 'Frankie', 'Harper', 'Jordyn', 'Kenzie', 'Logan', 'Morgan', 'Reese', 'Sloane', 'Toni'];
const LAST = ['Arbogast', 'Bellweather', 'Calloway', 'Dunmore', 'Eckhart', 'Fairbanks', 'Gaddis', 'Halverson', 'Ingram', 'Jessup', 'Kincaid', 'Lockhart', 'Merriweather', 'Northcutt', 'Overstreet', 'Pruitt', 'Quarles', 'Rutledge', 'Sorensen', 'Tolliver', 'Underhill', 'Vickery', 'Whitlock', 'Yarbrough', 'Zeller', 'Ashcraft', 'Blevins', 'Crowder', 'Delacroix', 'Easterly', 'Fenwick', 'Gentry', 'Holloway', 'Isley', 'Jowers', 'Kettering', 'Langford', 'McAlister', 'Nunley', 'Ogletree', 'Pendley', 'Redmond', 'Stringer', 'Thibodeaux', 'Varney', 'Wheatley', 'Ambrose', 'Brannigan', 'Cottrell', 'Dempsey', 'Elrod', 'Faircloth', 'Grissom', 'Huckabee', 'Kilgore', 'Lassiter', 'Mabry', 'Norwood', 'Pickett', 'Rountree', 'Satterfield', 'Treadway'];

/** A name compared for identity: case, punctuation and spacing ignored ("A.J. Allmendinger" = "AJ Allmendinger"). */
export function normName(n: string): string {
  return n.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function fictionalName(rng: Rng, used: Set<string>): string {
  const taken = new Set([...used].map(normName));
  for (let i = 0; i < 200; i++) {
    const n = `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
    if (!used.has(n) && !taken.has(normName(n))) {
      used.add(n);
      return n;
    }
  }
  const n = `${rng.pick(FIRST)} ${rng.pick(LAST)} ${used.size}`;
  used.add(n);
  return n;
}

const SPONSOR_A = ['Ridgeline', 'Blue Heron', 'Crossroads', 'Summit', 'Ironclad', 'Lakeshore', 'Redbird', 'Granite State', 'Prairie', 'Harbor', 'Tri-County', 'Old Mill', 'Copperhead', 'Northstar', 'Sunbelt', 'Big River', 'Piedmont', 'Clearwater', 'Keystone', 'Bluegrass', 'Gulf Coast', 'High Plains', 'Hometown', 'Riverbend'];
export const SPONSOR_CATEGORIES: Record<string, string[]> = {
  Parts: ['Auto Parts', 'Brake Supply', 'Bearings', 'Filters', 'Spark Plugs', 'Performance Parts'],
  Food: ['Barbecue', 'Snack Co.', 'Coffee Roasters', 'Sweet Tea', 'Jerky', 'Pizza Kitchen'],
  'Automotive services': ['Tire & Lube', 'Collision Centers', 'Car Wash', 'Towing', 'Auto Glass'],
  Technology: ['Data Systems', 'Wireless', 'Cloud Labs', 'Robotics', 'Analytics'],
  'Regional business': ['Credit Union', 'Hardware', 'Lumber Yard', 'Insurance Agency', 'Farm Supply', 'Realty'],
  Energy: ['Fuel Stops', 'Propane', 'Solar', 'Lubricants'],
};

export function fictionalSponsor(rng: Rng, category?: string): { name: string; category: string } {
  const cat = category ?? rng.pick(Object.keys(SPONSOR_CATEGORIES));
  return { name: `${rng.pick(SPONSOR_A)} ${rng.pick(SPONSOR_CATEGORIES[cat])}`, category: cat };
}

const PALETTE = ['#d7263d', '#1b4f9c', '#f4d35e', '#0b6e4f', '#ff7f11', '#111111', '#f5f5f5', '#6a2c70', '#00a6a6', '#9bc53d', '#e4572e', '#2e86ab', '#ffd23f', '#3d348b', '#c0c0c0', '#ff3cac', '#00b4d8', '#7b2d26'];

function hexToRgb(h: string) {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Choose a number fill/outline pair that stays readable against the paint. */
export function numberColorsFor(paint: string, preferred?: string): { fill: string; stroke: string } {
  if (preferred && contrastRatio(preferred, paint) >= 3) {
    return { fill: preferred, stroke: luminance(preferred) > 0.4 ? '#000000' : '#ffffff' };
  }
  return luminance(paint) > 0.35 ? { fill: '#111111', stroke: '#ffffff' } : { fill: '#ffffff', stroke: '#000000' };
}

export function liveryFor(team: string, number: string, salt = ''): Livery {
  const rng = new Rng(hashString(`${team}|${number}|${salt}`));
  const primary = rng.pick(PALETTE);
  let secondary = rng.pick(PALETTE);
  while (secondary === primary) secondary = rng.pick(PALETTE);
  let accent = rng.pick(PALETTE);
  while (accent === primary) accent = rng.pick(PALETTE);
  const nc = numberColorsFor(primary, rng.chance(0.5) ? accent : undefined);
  return { primary, secondary, accent, numberFill: nc.fill, numberStroke: nc.stroke };
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
