import {
  AlertTriangle,
  BarChart3,
  Brain,
  Castle,
  CloudRain,
  Coins,
  Compass,
  Crown,
  Flame,
  Hammer,
  Handshake,
  Map,
  Megaphone,
  PartyPopper,
  Ruler,
  Scale,
  ScrollText,
  Shield,
  Sparkles,
  Store,
  Sun,
  Swords,
  Target,
  Wheat,
} from 'lucide-react';
import type { KingMood, PromptIconKey } from '../brain';
import { BUILDINGS, buildingIconUrl } from '../data';

/** Resolve a real 3D-rendered WebP thumbnail URL for any building ID (handles model aliases!). */
export function resolveBuildingIconUrl(buildingId: string): string {
  const modelName = BUILDINGS[buildingId]?.model || buildingId;
  return buildingIconUrl(modelName);
}

/** Real vector icon for royal decrees / executed actions (also gracefully upgrades legacy saved emoji keys). */
export function ActionIcon({
  name,
  className = 'w-3.5 h-3.5 shrink-0',
}: {
  name?: string;
  className?: string;
}) {
  switch (name) {
    case 'hammer':
    case '🏗':
      return <Hammer className={className} />;
    case 'drafting':
    case '📐':
      return <Ruler className={className} />;
    case 'swords':
    case '⚔':
    case '⚔️':
      return <Swords className={className} />;
    case 'target':
      return <Target className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'scale':
    case '⚖':
    case '⚖️':
      return <Scale className={className} />;
    case 'wheat':
    case '🍞':
      return <Wheat className={className} />;
    case 'store':
    case '🏪':
      return <Store className={className} />;
    case 'coins':
    case '💰':
    case '🪙':
      return <Coins className={className} />;
    case 'castle':
    case '🏰':
      return <Castle className={className} />;
    case 'party':
    case '🎉':
      return <PartyPopper className={className} />;
    case 'map':
    case '🗺':
      return <Map className={className} />;
    case 'compass':
    case '🧭':
      return <Compass className={className} />;
    case 'trumpet':
    case '🎺':
      return <Megaphone className={className} />;
    case 'alert':
    case '⚠':
    case '⚠️':
      return <AlertTriangle className={className} />;
    default:
      return <ScrollText className={className} />;
  }
}

/** Real vector icon for contextual diplomacy prompt chips. */
export function PromptIcon({
  name,
  className = 'w-3.5 h-3.5 shrink-0',
}: {
  name: PromptIconKey;
  className?: string;
}) {
  switch (name) {
    case 'brain':
      return <Brain className={className} />;
    case 'party':
      return <PartyPopper className={className} />;
    case 'chart':
      return <BarChart3 className={className} />;
    case 'handshake':
      return <Handshake className={className} />;
    case 'swords':
      return <Swords className={className} />;
    case 'scale':
      return <Scale className={className} />;
    case 'castle':
      return <Castle className={className} />;
    case 'wheat':
      return <Wheat className={className} />;
    case 'trumpet':
      return <Megaphone className={className} />;
    case 'scroll':
    default:
      return <ScrollText className={className} />;
  }
}

/** Real vector icon representing the King's current royal mood. */
export function MoodIcon({
  mood,
  className = 'w-3.5 h-3.5 shrink-0',
}: {
  mood: KingMood;
  className?: string;
}) {
  switch (mood) {
    case 'خوشحال':
      return <Sun className={className} />;
    case 'مقتدر':
      return <Crown className={className} />;
    case 'نگران':
      return <CloudRain className={className} />;
    case 'مشتاق':
      return <Sparkles className={className} />;
    case 'محتاط':
      return <Shield className={className} />;
    case 'خشنود':
      return <Flame className={className} />;
    case 'متفکر':
    default:
      return <Scale className={className} />;
  }
}
