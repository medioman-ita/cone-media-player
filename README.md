# Cone Media Player

Lettore multimediale ispirato a VLC per TV LG webOS. Installabile da **Homebrew Channel**.

## Pubblicare una versione
```
git tag v1.1.0 && git push origin v1.1.0
```
GitHub Actions crea l'`.ipk` e il manifest `com.conemedia.player.manifest.json` e li allega alla release.

## Inserimento in Homebrew Channel
Copiare `webosbrew/com.conemedia.player.yml` in `packages/` di un fork di https://github.com/webosbrew/apps-repo e aprire una pull request.
