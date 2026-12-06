# Taken: Home Assistant-add-on (tijdelijke hosting)

Deze add-on draait de takenlijst van je vriend tijdelijk op jouw Home Assistant, los van je eigen opticien-add-on.

## 1. Op GitHub zetten

1. Maak op GitHub (account Vadumestru-OODK) een nieuwe repository: `taken-ha-addon` (mag privé, maar dan moet HA erbij kunnen; openbaar is het makkelijkst, er staan geen gegevens in).
2. Upload de inhoud van deze map (`repository.yaml` en de map `taken`).

## 2. Installeren in Home Assistant

1. Instellingen > Add-ons > Add-on winkel > ⋮ (rechtsboven) > **Repositories**.
2. Voeg toe: `https://github.com/Vadumestru-OODK/taken-ha-addon`
3. Zoek **Taken** in de winkel en installeer (het bouwen duurt een paar minuten).
4. Tabblad **Configuratie**: vul bij `token` een lange code in (dit is het wachtwoord voor je vriend). Laat `data_dir` op `/share/taken` staan.
5. Starten, en "Starten bij opstarten" aan.
6. Test in je thuisnetwerk: `http://IP-VAN-HA:8085`

## 3. Nginx Proxy Manager

1. Maak bij je DNS-provider een subdomein aan, bijv. `taken.oodk.nl`, naar je thuisadres (zoals je andere subdomeinen).
2. NPM > Proxy Hosts > Add:
   - Domain: `taken.oodk.nl`
   - Scheme `http`, Forward Hostname: IP van je HA, Port `8085`
   - Websockets Support: aan
   - Tabblad SSL: Let's Encrypt-certificaat aanvragen, Force SSL aan

## 4. Je vriend

- Telefoon: `https://taken.oodk.nl` openen, inloggen met de code, toevoegen aan beginscherm.
- Windows-widget: bij de eerste start `https://taken.oodk.nl` invullen.

## 5. Later verhuizen naar zijn Synology

1. Zet de Synology op volgens `LEESMIJ.md` uit het NAS-pakket.
2. Kopieer `todos.json` van je HA (Samba-share `share/taken/todos.json`, of via de File editor) naar `docker/taken/data/` op de Synology, voordat je de container start.
3. Widget: rechtsklik op het icoon bij de klok > **Serveradres wijzigen** > nieuw adres invullen.
4. Telefoon: nieuw adres openen, inloggen en opnieuw op het beginscherm zetten (oude snelkoppeling verwijderen).
5. Add-on stoppen en verwijderen, NPM-host en subdomein opruimen.

De taken staan in `/share/taken`, dus ze blijven bewaard bij updates van de add-on en gaan mee in je HA-back-ups.
