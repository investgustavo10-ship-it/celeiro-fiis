# Celeiro FIIs — Aplicativo Pessoal (PWA Offline)

Aplicativo pessoal de inteligência patrimonial, proventos, análise e alocação para **FIIs, FIAGRO e FI-Infra**.

## O que está incluído
- `index.html`: Interface mobile-first com as 8 áreas (Início, Carteira/Marco Zero, Proventos, Movimentações, Análise, Estratégia, Cenário Macro, Backup).
- `styles.css`: Identidade visual verde escuro + dourado discreto + neutros.
- `app.js`: Motor financeiro, armazenamento local **IndexedDB** (offline, sem servidor), backup/restauração em JSON.
- `manifest.webmanifest` e `sw.js`: Configuração de PWA instalável e funcionamento offline.
- `icons/icon-192.png` e `icons/icon-512.png`: Ícones do app para Android.
- `tests.js`: Testes dos cálculos de preço médio, venda, provento por cota e preservação histórica.

## Como instalar no Android (grátis, via PWA)
> **Importante:** este pacote é um **PWA** (não é um APK nativo). Para instalar no Android com funcionamento offline, os arquivos precisam estar publicados em HTTPS.

1. Crie uma conta gratuita no **GitHub** (ou **Netlify** / **Cloudflare Pages**).
2. Suba todos os arquivos desta pasta para um repositório (ex: `celeiro-fiis`) e ative o **GitHub Pages** (Settings → Pages → Deploy from branch `main`).
3. Abra o link HTTPS gerado no **Google Chrome** do seu celular Android.
4. Toque no menu `⋮` e escolha **"Instalar aplicativo"** (ou **"Adicionar à tela inicial"**).
5. O ícone do **Celeiro FIIs** aparecerá na sua tela inicial e abrirá em tela cheia, funcionando offline.

## Backup e Restauração
- Todos os dados ficam salvos localmente no seu aparelho (IndexedDB).
- Limpar os dados do navegador ou perder o celular pode apagar sua carteira.
- Acesse **Mais → Backup → Exportar backup completo (JSON)** regularmente e guarde o arquivo no Google Drive ou outro local seguro.
