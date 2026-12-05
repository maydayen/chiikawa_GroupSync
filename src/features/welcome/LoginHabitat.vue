<script setup>
import Otter from '../../components/Otter.vue'
defineProps({ busy: Boolean })
</script>

<template>
 <div class="habitat">
  <svg class="habitat-landscape" viewBox="0 0 480 380" fill="none" aria-hidden="true">
   <defs>
    <linearGradient id="login-water" x1="240" y1="190" x2="240" y2="380" gradientUnits="userSpaceOnUse"><stop stop-color="#cbdcf4"/><stop offset=".55" stop-color="#90b6d9"/><stop offset="1" stop-color="#6585bd"/></linearGradient>
    <linearGradient id="login-bank" x1="80" y1="200" x2="120" y2="380" gradientUnits="userSpaceOnUse"><stop stop-color="#a8b8cf"/><stop offset="1" stop-color="#465c87"/></linearGradient>
    <linearGradient id="login-stone" x1="210" y1="252" x2="240" y2="310" gradientUnits="userSpaceOnUse"><stop stop-color="#f0eff8"/><stop offset=".55" stop-color="#c5c8df"/><stop offset="1" stop-color="#909dbd"/></linearGradient>
    <radialGradient id="login-light"><stop stop-color="#fff9e9" stop-opacity=".85"/><stop offset="1" stop-color="#fff9e9" stop-opacity="0"/></radialGradient>
   </defs>
   <ellipse cx="176" cy="132" rx="208" ry="165" fill="url(#login-light)"/>
   <path d="M0 213Q84 174 174 204T348 194T480 203V380H0Z" fill="url(#login-water)"/>
   <path d="M0 208Q53 198 93 220T148 251Q123 266 63 259T0 287Z" fill="#b7c5d7"/>
   <path d="M480 196Q421 197 384 224T349 246Q401 256 480 235Z" fill="#bdc7de"/>
   <g stroke="#f2f3ff" stroke-opacity=".55" stroke-width="2" stroke-linecap="round">
    <path d="M121 229H168M297 218H346M29 284H78M361 283H422M175 336H273M306 354H350"/>
    <ellipse class="water-ripple" cx="239" cy="297" rx="115" ry="22"/>
    <path d="M148 316Q239 342 330 314"/>
   </g>
   <path d="M145 287Q149 263 183 259Q196 241 233 247Q264 240 292 259Q329 263 337 286Q331 309 239 310Q164 312 145 287Z" fill="url(#login-stone)"/>
   <path d="M164 279Q237 256 312 278" stroke="#fff" stroke-opacity=".45" stroke-width="3" stroke-linecap="round"/>
   <ellipse cx="236" cy="281" rx="62" ry="10" fill="#344579" opacity=".16"/>
   <path d="M0 323Q54 302 104 328T169 380H0ZM480 307Q435 297 401 324T355 380H480Z" fill="url(#login-bank)"/>
   <g fill="url(#login-stone)">
    <path d="M45 317Q45 294 69 294Q95 292 103 312Q103 327 73 328Q46 329 45 317Z"/>
    <path d="M92 334Q95 319 115 318Q134 319 139 332Q132 345 113 345Q96 345 92 334Z"/>
    <path d="M374 304Q374 279 399 278Q427 278 435 300Q433 314 404 317Q381 318 374 304Z"/>
    <path d="M413 332Q413 317 433 314Q455 313 461 330Q451 342 433 342Q419 341 413 332Z"/>
   </g>
   <g class="habitat-reeds" stroke="#517c80" stroke-width="3" stroke-linecap="round">
    <path d="M70 304Q73 253 59 218M79 308Q92 253 92 205M85 310Q100 280 112 263M402 290Q396 243 407 203M413 290Q425 248 428 227"/>
    <path d="M62 229L59 209M93 216L94 196M407 214L410 194" stroke="#7b7c9f" stroke-width="8"/>
    <path d="M76 281Q49 263 48 247Q67 249 76 281ZM91 285Q114 251 125 254Q119 271 91 285ZM413 271Q433 249 444 252Q438 268 413 271Z" fill="#6c9997" stroke="none"/>
   </g>
  </svg>
  <div class="habitat-host"><Otter :state="busy ? 'thinking' : 'normal'" /></div>
 </div>
</template>

<style scoped>
.habitat { position:relative; width:calc(100% + 88px); margin:12px -44px -44px; aspect-ratio:480 / 380; isolation:isolate }
.habitat-landscape { display:block; width:100%; height:100% }
.habitat-host { position:absolute; width:43%; left:28.5%; bottom:22%; z-index:1 }
.habitat-host :deep(.otter) { width:100%; height:auto; display:grid }
.habitat-host :deep(.sync-otter) { display:block; max-width:none }
.habitat-host :deep(.mood-normal .floating) { animation:none }
.habitat-host :deep(.mood-normal .left-paw) { transform-origin:right bottom; animation:hello 6s ease-in-out infinite }
.water-ripple { transform-box:fill-box; transform-origin:center; animation:ripple 6s ease-in-out infinite }
@keyframes hello { 0%,12%,100% { transform:rotate(0) } 3%,9% { transform:rotate(33deg) translateY(-8px) } 6% { transform:rotate(19deg) translateY(-5px) } }
@keyframes ripple { 0%,100% { transform:scale(1); opacity:.45 } 50% { transform:scale(1.06); opacity:.8 } }
@media(max-width:760px) { .habitat { width:calc(100% + 48px); margin:0 -24px -24px } }
@media(prefers-reduced-motion:reduce) { .water-ripple,.habitat-host :deep(.left-paw) { animation:none!important } }
</style>
