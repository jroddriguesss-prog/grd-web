// Configuração PÚBLICA. Nunca coloque aqui a chave secreta (sb_secret_...).
// A proteção dos dados está no Supabase (login + regras por papel), não neste arquivo.
export const CONFIG = {
  url: "https://xclhuybxekycsobtlrdo.supabase.co",
  chavePublica: "sb_publishable_dINhBR-W5AXE0bYDuTUD3Q_DV57zU-i",
  dominio: "grd.teste",
  protocolo: 8,
  // Chave PÚBLICA das notificações (VAPID). A privada fica só no notebook da ponte.
  vapidPublica: "BNHgjzVQ6cyDdFWglHJ6u6Ixut-PTXdh6ST0MiF-j2VCLx0FLCXjGlzxPExXgAHed_EQ85kllbwdWiMzDTwYLqY",
};
