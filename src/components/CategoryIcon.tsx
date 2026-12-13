import { Footprints, Gem, House, Package, PackageOpen, Shirt, ShoppingBasket, Smartphone, SprayCan } from 'lucide-react'
import { DepthIcon } from './ui'

// Presentation only. Unknown and merchant-defined categories use the package glyph.
const glyphs = new Map([
  ['مواد غذائية وبقالة', ShoppingBasket], ['ملابس', Shirt], ['ملابس وأحذية', Shirt],
  ['أحذية', Footprints], ['عطور وتجميل', SprayCan], ['جوالات وإلكترونيات', Smartphone],
  ['أدوات منزلية', House], ['إكسسوارات', Gem], ['جملة وتوزيع', PackageOpen], ['غير مصنف', Package],
])

export function CategoryIcon({ name }: { name?: string }) {
  return <DepthIcon icon={glyphs.get(name ?? '') ?? Package} kind="products" />
}
