# Publicar en GitHub Pages

```powershell
cd "C:\Users\Enzo Marani\Desktop\Mezclon_Movil"
git init -b main
git add -A
git commit -m "Mezclon Movil 0.1.0"
gh repo create Fench-bot/mezclon-movil --public --source . --push
gh api -X POST repos/Fench-bot/mezclon-movil/pages -f "source[branch]=main" -f "source[path]=/"
```
Abrir (con internet, una vez): https://fench-bot.github.io/mezclon-movil/
- Android/Chrome: menú ⋮ → «Instalar app» / «Agregar a pantalla principal».
- iPhone/Safari: Compartir → «Agregar a pantalla de inicio».

Para sacar una versión nueva: cambiar `VERSION` en `version.js`, y `git add -A; git commit; git push`.
Los teléfonos la bajan solos con internet y avisan «Hay una versión nueva».
