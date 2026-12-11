
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { CartItem, ProductVariant, ProductAddon, MenuItem } from '../types';

interface CartState {
  cart: CartItem[];
  heldOrders: { id: string, cart: CartItem[], timestamp: string }[];
  /** quantity defaults to 1; weighted items pass the scale weight in kg */
  addToCart: (item: MenuItem, variant: ProductVariant | null, addons: ProductAddon[], quantity?: number) => void;
  removeFromCart: (index: number) => void;
  updateQuantity: (index: number, delta: number) => void;
  updateItemNote: (index: number, note: string) => void;
  clearCart: () => void;
  holdOrder: () => void;
  resumeOrder: (id: string) => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      cart: [],
      heldOrders: [],
      addToCart: (item, variant, addons, quantity = 1) => set((state) => {
        const qty = Number.isFinite(quantity) && quantity > 0 ? Math.round(quantity * 1000) / 1000 : 1;
        // Variant prices are surcharges over the base price (seed data: small=0, large=+10)
        const itemPrice = item.basePrice + (variant ? variant.price : 0);
        const addonsPrice = addons.reduce((sum, a) => sum + a.price, 0);
        const finalPrice = itemPrice + addonsPrice;

        const existingIdx = state.cart.findIndex(i => 
          i.id === item.id && 
          i.selectedVariant?.id === variant?.id &&
          JSON.stringify(i.selectedAddons.map(a => a.id).sort()) === JSON.stringify(addons.map(a => a.id).sort())
        );

        if (existingIdx > -1) {
          const newCart = [...state.cart];
          newCart[existingIdx] = { 
            ...newCart[existingIdx], 
            quantity: Math.round((newCart[existingIdx].quantity + qty) * 1000) / 1000
          };
          return { cart: newCart };
        }

        const newItem: CartItem = { 
          ...item, 
          quantity: qty,
          notes: '',
          selectedVariant: variant || undefined, 
          selectedAddons: addons, 
          totalItemPrice: finalPrice 
        };
        return { cart: [...state.cart, newItem] };
      }),
      removeFromCart: (index) => set((state) => ({
        cart: state.cart.filter((_, i) => i !== index)
      })),
      updateQuantity: (index, delta) => set((state) => {
        const newCart = [...state.cart];
        const newQty = newCart[index].quantity + delta;
        if (newQty <= 0) {
          return { cart: state.cart.filter((_, i) => i !== index) };
        }
        newCart[index] = { ...newCart[index], quantity: newQty };
        return { cart: newCart };
      }),
      updateItemNote: (index, note) => set((state) => {
        const newCart = [...state.cart];
        newCart[index] = { ...newCart[index], notes: note };
        return { cart: newCart };
      }),
      clearCart: () => set({ cart: [] }),
      holdOrder: () => set((state) => {
        if (state.cart.length === 0) return state;
        const newHeld = {
            id: Date.now().toString(),
            cart: [...state.cart],
            timestamp: new Date().toISOString()
        };
        return { heldOrders: [newHeld, ...state.heldOrders], cart: [] };
      }),
      resumeOrder: (id) => set((state) => {
          const order = state.heldOrders.find(o => o.id === id);
          if (!order) return state;
          return {
              cart: order.cart,
              heldOrders: state.heldOrders.filter(o => o.id !== id)
          };
      })
    }),
    {
      name: 'smart-pos-cart-storage-v2',
    }
  )
);
