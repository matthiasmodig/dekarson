# Dashboardprototyp – 13 december 2026

Bas: main 1cabe7c3df781d08347074c9cd326b8da822edf8. Befintlig dev har 96 egna commits och saknar 53 från main; ingen automatisk merge. Render dekarson-dev följer dashboard-utveckling-2026-12, PR-previews avstängda. Ingen ändring av Render eller befintliga branches. Prototypen byggs under prototype/ och får endast läsa data; ingen styrning eller credentials. Ingen publik preview innan säker åtkomst verifierats.

## Datakontrakt
- Befintlig index.html har loadVars(), renderEnergyCheck(), energyClimateIndex(), energyPriceExposure(), periodValues(), hpoPeriodSummary(), climateVerifiedHistory(). Återanvänd läsdata via adapter, inte kopiera autentisering.
- Dygnsarkiv per fastighet: total, heat, house, ev, other, hp, minutes, pricedMinutes, cost, categoryCost, outSum, outMinutes, nibeEnergy, nibeProduction, nibeMinutes, negativeMinutes. 236 hp endast vid matchad täckning. Kvartsarkiv och prisarkiv finns i befintlig kod. Inga privata värden i Git.
- Viktig avvikelse: befintlig energyClimateIndex kräver exakt matchad mättid och filtrerar negativeMinutes; tidigare decemberprov använde temperaturmedel trots mindre luckor. Visa preliminär skattning separat, aldrig certifierad poäng vid bristande matchning.
- Bas 17°C, summera energi och GD innan division. Varmvatten/eldning och komfort som separata förklaringar. COP = matchad termisk/elektrisk energi, ej medel av COP.
- Pris: faktisk kostnad, tidsvägt pris, förbrukningsvägt pris, referenskostnad. Realistisk potential kräver kända fönster, behov, effekt och priser tillgängliga vid beslut. Saknas => ej bedömbart. Låg flexibilitet traktor MV/batteri, hög uterum, mycket hög entréplatta/elbil, tvätt/tork hela helgen.
- Perioder: idag mot hela igår även vid ofullständigt dygn; pågående vecka/månad/år mot hela föregående, prognos hel mot hel. Tydliga datum och täckning. Fasta avgifter endast hela månadsrapporter.
- Poäng experimentella, justerbara, 100 vid bästa realistiska utfall; ingen dubbelbelöning COP och kWh/GD. Komfortvillkor före slutpoäng. Kostnadsdekomposition exakt och dokumenterad.
## Arbetsordning
1. Inventering och isolering (klar).
2. Beräkningsmodul och testfall.
3. Responsiv översikt och periodväljare.
4. Energi, graddagar, poänglaboratorium.
5. Pris och kostnadsanalys.
6. Värmepump, klimat, komfort.
7. Historik, jämförelse, prognos, datakvalitet.
8. Test och rapport, ingen produktionspublicering.

## Etapp 2 – 01:30
Ren beräkningsmodul analytics.mjs och syntetiska regressionstest analytics.test.mjs. Kör med node prototype/analytics.test.mjs. Matchade respektive preliminära GD-mått separerade; strikt matchning är konservativ och måste stämmas av mot arkivets verkliga semantik. Kostnadsbrygga, verifierad prispotential, experimentell poäng, COP, linjär prognos och kalenderperioder. Ingen dataadapter eller UI ännu. Prognos är endast enkel referensmodell. Prisoptimeringens schemaläggare återstår. Korrigerat periodkontrakt: pågående dygn mot hela gårdagen enligt uppdraget. Ingen deploy.

## Etapp 3 – 02:28
Responsiv fristående prototype/index.html, dashboard.css och dashboard.mjs. Gemensam fastighets- och periodväljare, nio analysområden, klickbara KPI, lokalt JSON-arkiv utan nätverk eller skrivning. Översikt, grundläggande energi/GD/COP, fastighetsjämförelse och täckningstabell. Övriga områden markerade under utveckling. Ingen liveadapter, inga privata data i Git. Arkivets exakta form och täckning måste verifieras; ingen browser- eller regressionstestkörning ännu. Ordinarie styrfunktioner kvar i oförändrad index.html. Ingen deploy.
