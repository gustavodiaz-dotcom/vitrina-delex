# Vitrina Delex

Catálogo para celular de los productos que Delex tiene en stock en Mercado Libre. Se publica gratis con GitHub Pages y se sincroniza solo, cada 15 minutos, con la API oficial de Mercado Libre.

## Cómo funciona

- `site/`: la página (`index.html`), el banner, el logo y `products.json`, el catálogo que la página lee.
- `scripts/sync.mjs`: lee las publicaciones activas con stock de la cuenta Delex (precio, precio anterior, cantidad, fotos, categoría, descripción) y reescribe `site/products.json`.
- `.github/workflows/sync.yml`: corre la sincronización cada 15 minutos. Si el catálogo cambió, guarda el cambio y vuelve a publicar el sitio.
- `data/token.enc`: el acceso a Mercado Libre, **cifrado** con el secreto `TOKEN_KEY`. Sin ese secreto no sirve para nada.
- `data/cache.json`: caché de categorías y descripciones, para no consultar todo en cada pasada.

Qué se refleja en el sitio:
- cambios de precio y de cantidad;
- ventas nuevas (cuando una publicación llega a 0 unidades, sale del sitio);
- publicaciones pausadas o eliminadas (salen del sitio);
- publicaciones nuevas (aparecen solas).

Las ventas hechas en el mesón deben descontarse también en Mercado Libre para que el stock calce.

## Secretos (Settings → Secrets and variables → Actions)

| Nombre | Valor |
|---|---|
| `ML_CLIENT_ID` | App ID de la aplicación "Vitrina Delex" en developers.mercadolibre.cl |
| `ML_CLIENT_SECRET` | Secret Key de esa aplicación |
| `TOKEN_KEY` | Una frase larga cualquiera; sirve para cifrar el acceso guardado |

## Autorización inicial (una sola vez, o si se revoca el acceso)

1. Abre en el navegador, con la sesión de vendedor de Delex iniciada:
   `https://auth.mercadolibre.cl/authorization?response_type=code&client_id=APP_ID&redirect_uri=https://www.delex.cl/`
   (reemplaza `APP_ID`).
2. Acepta. Te lleva a delex.cl con una dirección que termina en `?code=TG-...`. Copia el código `TG-...`.
3. En GitHub: **Actions → Sincronizar vitrina con Mercado Libre → Run workflow**, pega el código en el campo y ejecuta. El código vence en pocos minutos, así que hazlo enseguida.

Desde ahí corre solo.

## Si algo falla

- En **Actions** aparece en rojo y GitHub avisa por correo.
- "No hay token guardado" u "OAuth 400": repite la autorización inicial.
- Mientras tanto, el sitio sigue mostrando el último catálogo bueno.
