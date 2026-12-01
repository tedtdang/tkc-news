// Địa chỉ project Supabase và khóa công khai (publishable/anon).
// Hai giá trị này được phép nằm trong mã nguồn web: dữ liệu được bảo vệ bằng Row Level Security.
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY: string = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";
