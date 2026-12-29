import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string

/** Supabase está APAGADO por defecto: hay que pedirlo con VITE_USE_SUPABASE=true (y tener url + key). */
export const USE_SUPABASE = import.meta.env.VITE_USE_SUPABASE === 'true'
export const SUPABASE_ENABLED = USE_SUPABASE && !!(url && key)

// Con Supabase apagado no se crea el cliente: evita el intento de restaurar
// sesión (refresh_token) contra el proyecto cuando url+key existen pero está off.
export const supabase = SUPABASE_ENABLED
  ? createClient(url, key)
  : (null as unknown as ReturnType<typeof createClient>)
