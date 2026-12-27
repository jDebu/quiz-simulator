import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string

/** Supabase está APAGADO por defecto: hay que pedirlo con VITE_USE_SUPABASE=true (y tener url + key). */
export const USE_SUPABASE = import.meta.env.VITE_USE_SUPABASE === 'true'
export const SUPABASE_ENABLED = USE_SUPABASE && !!(url && key)

export const supabase = createClient(
  url || 'http://placeholder',
  key || 'placeholder',
)
