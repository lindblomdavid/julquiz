# Julquiz

Kahoot-liknande julquiz med fritextsvar som rättas av Claude. Next.js på Vercel, Supabase som databas.

- `/` – deltagarna går med och svarar på mobilen
- `/screen` – storskärmen, quizledaren styr härifrån (mellanslag/Enter går vidare)
- `/admin` – lägg till och ändra frågor

Båda kräver quizledarens kod.

## Så funkar rättningen

1. Svaret skickas till Supabase Edge Function `submit-answer` (`supabase/functions/submit-answer`).
2. Databasen sparar svaret och svarstiden och jämför med facit och "Godkänn också". Exakt träff rättas direkt.
3. Annars frågar funktionen Claude (`ANTHROPIC_API_KEY` ligger som secret i Supabase). Svarar Claude inte inom 5 sekunder markeras kortet KOLLA.
4. Quizledaren kan vända Rätt/Fel genom att trycka på stämpeln.

Facit lämnar aldrig servern innan frågan är stängd.

## Köra lokalt

```bash
npm install
npm run dev
```

Supabase-adressen och den publika nyckeln har standardvärden i `lib/supabase.ts`; se `.env.example` om de behöver bytas.
