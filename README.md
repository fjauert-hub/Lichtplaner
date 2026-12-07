# Lichtplaner (Web-App für den iPhone-Home-Bildschirm)

Wetter, Wolkenschichten, Sonne und Mond für Foto-Orte. Läuft im Browser, lässt sich auf dem iPhone wie eine App installieren.

## Veröffentlichen (einmalig, kostenlos mit GitHub Pages)
1. Auf github.com ein neues Repository anlegen (z. B. `lichtplaner`, öffentlich).
2. „Add file → Upload files“ und **den gesamten Inhalt dieses Ordners** hineinziehen (index.html, app.js, … sowie die Ordner `icons` und `vendor`), dann „Commit changes“.
3. Im Repository: Settings → Pages → „Deploy from a branch“ → Branch `main`, Ordner `/ (root)` → Save.
4. Nach ca. einer Minute ist die App unter `https://DEIN-NAME.github.io/lichtplaner/` erreichbar.

(Alternative ohne Konto: den Ordner auf https://app.netlify.com/drop ziehen.)

## Auf dem iPhone installieren
Adresse in **Safari** öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**. Danach startet sie im Vollbild mit eigenem Icon.

## Bedienung
- **Vorhersage** (aufgebaut wie Apple Wetter):
  - oben das beste Licht der nächsten 10 Tage und eine Stundenleiste für 24 h mit Goldener/Blauer Stunde;
  - darunter eine Zeile pro Tag mit Bewertung (0–100) für Aufgang, Untergang und Sterne;
  - Antippen eines Tages zeigt Wolkenschichten, Regen, Wind, Sicht, Nebel, Dunst und für die Nacht Milchstraße, Polarlicht und Tau.
- **Licht & Bedingungen:** Kacheln für Lichtcharakter (weich/hart), Wolken, Fernsicht & Dunst/Saharastaub, Nebel & Tau, Wind (Stativ/Drohne), Milchstraße, Polarlicht und Mond. Jede Kachel öffnet ein Diagramm mit kurzer Erklärung.
- **Karte:** Tippen setzt den Ort. Linien zeigen Aufgang/Untergang (orange/rot), Sonne und Mond zur gewählten Uhrzeit und Mondauf-/-untergang. Unten Datum und Uhrzeit verschieben, „Satellit“ wechselt die Kartenansicht.
- **Radar (Karte → „Radar“):** Regenradar und Wolken (Satellit) vom Deutschen Wetterdienst, mit Zeitraffer der letzten Stunde. Abdeckung: vor allem Deutschland und Umgebung.
- **Sonne & Mond:** Kompass, Tagesverlauf (ziehen), Goldene/Blaue Stunde, Dämmerungen, Mondphase, nächster Voll-/Neumond, Foto-Hinweise.
- **Ort (oben):** Suche, „Mein Standort“, Orte speichern.

## Datenquellen
Radar/Satellit: Deutscher Wetterdienst (GeoNutzV, Quellenangabe in der Karte). Wetter: Open-Meteo (ohne Konto, nicht-kommerziell). Aerosole/Saharastaub: Copernicus CAMS über Open-Meteo Air Quality. Kp-Index (Polarlicht): NOAA Space Weather Prediction Center. Karten: OpenStreetMap / Esri. Ortsnamen: Nominatim. Sonne und Mond werden auf dem Gerät berechnet (auch offline).
Beim Benutzen werden die Koordinaten an diese Dienste gesendet.

## Wie die Bewertung entsteht
Hohe und mittelhohe Wolken (ca. 30–60 %) bei freiem Horizont geben die schönsten Farben. Tiefe Wolken, Regenrisiko und Dunst senken den Wert. Klarer Himmel gibt sauberes, aber farbarmes Licht (mittlerer Wert). Das ist eine Faustregel, kein Garant.
