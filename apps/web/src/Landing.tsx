// The start page: what Fabric is, the two ways to use it, how to install it, guides and questions.
import {useEffect, useState, type ReactNode} from "react";
import {es, t} from "./lang.ts";
import "./landing.css";

const REPO="https://github.com/cpantaleon06-coder/FABRIC";
const APP="./?app";

function useInstaller(){
  const url=new URL("install.sh",document.baseURI).href;
  const [there,setThere]=useState(false);
  useEffect(()=>{void fetch(url,{method:"HEAD"}).then(r=>setThere(r.ok&&!r.redirected&&!/html/i.test(r.headers.get("Content-Type")??"")),()=>{})},[]);
  return there?`curl -fsSL ${url} | sh`:`git clone ${REPO} fabric\ncd fabric\n./Fabric.sh`;
}

const ROWS:[string,string,string][]=[
  [t("For","Para"),t("You, in this browser","Ti, en este navegador"),t("You and your team","Ti y tu equipo")],
  [t("Agents","Agentes"),t("The included model, or your own key","El modelo incluido o tu propia clave"),t("Your Claude Code, Codex and Ollama, found by themselves, and the included model","Tu Claude Code, Codex y Ollama, que Fabric encuentra solo, y el modelo incluido")],
  [t("Sources","Fuentes"),t("Files that you add","Archivos que agregas"),t("Files that you add, and the folders of your projects","Archivos que agregas y las carpetas de tus proyectos")],
  [t("Where your work is","Dónde queda tu trabajo"),t("In this browser","En este navegador"),t("On your computer. What you share goes in the project's folder","En tu computadora. Lo que compartes va en la carpeta del proyecto")],
  [t("You need","Necesitas"),t("Nothing else","Nada más"),t("Linux or macOS","Linux o macOS")],
];

const GUIDES:[string,ReactNode][]=[
  [t("Make your first document","Haz tu primer documento"),<ol>
    <li>{t("Open Fabric and add your files, or paste your notes.","Abre Fabric y agrega tus archivos, o pega tus notas.")}</li>
    <li>{t("Write what you need, such as \"a plan with owners and dates\".","Escribe lo que necesitas, por ejemplo \"un plan con responsables y fechas\".")}</li>
    <li>{t("Press Create document. Two agents read at the same time, the third one writes.","Pulsa Crear documento. Dos agentes leen al mismo tiempo y el tercero escribe.")}</li>
    <li>{t("Look at the quotations that Fabric did not find in your sources. Then edit, download or ask for changes.","Mira las citas que Fabric no encontró en tus fuentes. Después edita, descarga o pide cambios.")}</li></ol>],
  [t("Work with Claude Code and Codex","Trabaja con Claude Code y Codex"),<ol>
    <li>{t("Install Fabric on the computer where you already use them, and open it.","Instala Fabric en la computadora donde ya los usas y ábrelo.")}</li>
    <li>{t("They appear under Team. One writes and the other reviews. Change it with the menus.","Aparecen en Equipo. Uno escribe y el otro revisa. Cámbialo con los menús.")}</li>
    <li>{t("If one of them says that it has no session, open it once, sign in and try again.","Si alguno dice que no tiene sesión, ábrelo una vez, inicia sesión y vuelve a intentar.")}</li></ol>],
  [t("Use files of another project","Usa archivos de otro proyecto"),<ol>
    <li>{t("In the installed Fabric, open From this computer, under Sources.","En Fabric instalado, abre Desde esta computadora, en Fuentes.")}</li>
    <li>{t("Go to any folder and press a file to add it to your notebook.","Entra a cualquier carpeta y pulsa un archivo para agregarlo a tu cuaderno.")}</li>
    <li>{t("To move there, press Work in this folder. Your other projects stay in the list.","Para mudarte ahí, pulsa Trabajar en esta carpeta. Tus otros proyectos quedan en la lista.")}</li></ol>],
  [t("Work with your team","Trabaja con tu equipo"),<ol>
    <li>{t("Put the project in a folder that your team already shares: Drive, Dropbox or git.","Pon el proyecto en una carpeta que tu equipo ya comparta: Drive, Dropbox o git.")}</li>
    <li>{t("Open that folder in Fabric, write your name and press Share with my team.","Abre esa carpeta en Fabric, escribe tu nombre y pulsa Compartir con mi equipo.")}</li>
    <li>{t("The others see it under From your team. If two people change it at once, both versions are kept.","Los demás lo ven en De tu equipo. Si dos personas lo cambian a la vez, se guardan las dos versiones.")}</li></ol>],
];

const QUESTIONS:[string,string][]=[
  [t("Why more than one agent?","¿Por qué más de un agente?"),t("An agent rarely sees its own mistakes. In Fabric one proposes, another looks for errors, and the one that writes gets both parts. With Claude Code and Codex installed, they are two different companies' models.","Un agente casi nunca ve sus propios errores. En Fabric uno propone, otro busca errores y el que escribe recibe ambas partes. Con Claude Code y Codex instalados, son modelos de dos empresas distintas.")],
  [t("How do I know that it did not invent something?","¿Cómo sé que no inventó algo?"),t("Fabric looks for each quotation of the document in your sources, word for word and without AI, and shows the ones that are not there. It does not check the conclusions, so read the document before you use it.","Fabric busca cada cita del documento en tus fuentes, palabra por palabra y sin IA, y te muestra las que no están. No comprueba las conclusiones, así que lee el documento antes de usarlo.")],
  [t("Does it cost anything?","¿Cuesta algo?"),t("Fabric is free and open source. The included model has a daily limit. Claude Code and Codex use the account that you already have with them, with its own limits.","Fabric es gratis y de código abierto. El modelo incluido tiene un límite diario. Claude Code y Codex usan la cuenta que ya tienes con ellos, con sus propios límites.")],
  [t("Who sees my documents?","¿Quién ve mis documentos?"),t("The services that run the agents you choose: Fabric names them beside the button before you send anything. With an Ollama model that runs on your computer, the text does not leave it.","Los servicios de los agentes que eliges: Fabric los nombra junto al botón antes de enviar nada. Con un modelo de Ollama que corre en tu computadora, el texto no sale de ella.")],
  [t("Can I collaborate on the web version?","¿Puedo colaborar en la versión web?"),t("No. The web version is a personal space. To work with your team, install Fabric.","No. La versión web es un espacio personal. Para trabajar con tu equipo, instala Fabric.")],
  [t("Which files can I use?","¿Qué archivos puedo usar?"),t("Text files for now: TXT, MD and CSV. Copy the text of a PDF or Word file and paste it.","Por ahora archivos de texto: TXT, MD y CSV. De un PDF o Word, copia el texto y pégalo.")],
  [t("Does it work on Windows?","¿Funciona en Windows?"),t("The web version does. The installed one has only been made for Linux and macOS.","La versión web sí. La instalada solo está hecha para Linux y macOS.")],
];

const TERMS:[string,string][]=[
  [t("The service","El servicio"),t("Fabric is free, open source software under the Apache 2.0 license. It comes as it is, without a warranty, and it can change or stop.","Fabric es software gratuito y de código abierto con licencia Apache 2.0. Se ofrece tal como está, sin garantía, y puede cambiar o dejar de funcionar.")],
  [t("Your content","Tu contenido"),t("Your documents are yours. Add only what you have the right to use and to send to the AI service that you choose. Do not add passwords or other people's private data.","Tus documentos son tuyos. Agrega solo lo que tengas derecho a usar y a enviar al servicio de IA que elijas. No agregues contraseñas ni datos privados de otras personas.")],
  [t("The answers","Las respuestas"),t("AI can be wrong. Read each document before you use it. Fabric does not give legal, medical or financial advice.","La IA se puede equivocar. Lee cada documento antes de usarlo. Fabric no da consejos legales, médicos ni financieros.")],
  [t("Where your text goes","A dónde va tu texto"),t("With the included model, your task and sources pass through this site to Cloudflare Workers AI. With your own key or an installed agent, they go to that provider, under its terms.","Con el modelo incluido, tu tarea y tus fuentes pasan por este sitio a Cloudflare Workers AI. Con tu propia clave o un agente instalado, van a ese proveedor, con sus condiciones.")],
  [t("What is stored","Qué se guarda"),t("Your notebooks, your settings and your key stay in this browser, and Fabric needs them to work. Opened on your own computer, the assistant also keeps its settings in a cookie. There are no advertising or tracking cookies. To limit its use, the included model counts the calls of each connection during a day.","Tus cuadernos, tu configuración y tu clave se quedan en este navegador, y Fabric los necesita para funcionar. Abierto en tu propia computadora, el asistente también guarda su configuración en una cookie. No hay cookies de publicidad ni de seguimiento. Para limitar su uso, el modelo incluido cuenta las llamadas de cada conexión durante un día.")],
  [t("How to delete it","Cómo borrarlo"),t("Delete this site's data in your browser. In the installed version, delete the notebook's file in the project's folder too.","Borra los datos de este sitio en tu navegador. En la versión instalada, borra también el archivo del cuaderno en la carpeta del proyecto.")],
];

const ACCEPTED="fabric-terms", VERSION="2027-01-01";
export function Notice(){
  const [open,setOpen]=useState(()=>{try{return localStorage.getItem(ACCEPTED)!==VERSION}catch{return true}});
  if(!open) return null;
  return <section className="notice" aria-label={t("Cookies and terms","Cookies y condiciones")}>
    <p>{t("Fabric keeps your notebooks and settings in this browser. It uses no advertising or tracking cookies. By using it you accept the ","Fabric guarda tus cuadernos y tu configuración en este navegador. No usa cookies de publicidad ni de seguimiento. Al usarlo aceptas los ")}<a href="./#terms">{t("terms and the privacy notice","términos y el aviso de privacidad")}</a>.</p>
    <button onClick={()=>{try{localStorage.setItem(ACCEPTED,VERSION)}catch{/* it asks again next time */}setOpen(false)}}>{t("Accept","Aceptar")}</button>
  </section>;
}

export function Landing({assistant}:{assistant:ReactNode}){
  const command=useInstaller();
  const [said,say]=useState("");
  useEffect(()=>{
    document.title=t("Fabric | Your agents, one document","Fabric | Tus agentes, un documento");
    document.documentElement.lang=es?"es":"en";
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  },[]);
  return <div className="landing">
    <header><a className="brand" href="./">Fabric</a>
      <nav aria-label={t("Sections","Secciones")}><a href="#install">{t("Install","Instalar")}</a><a href="#guides">{t("Guides","Guías")}</a><a href="#questions">{t("Questions","Preguntas")}</a></nav>
      <a className="go" href={APP}>{t("Open Fabric","Abrir Fabric")}</a></header>

    <section className="first">
      <div><h1>{t("Your AI agents, working on one document","Tus agentes de IA, trabajando en un mismo documento")}</h1>
        <p>{t("Add your notes and say what you need. One agent proposes, another looks for errors, a third one writes. Fabric then checks each quotation against your sources.","Agrega tus notas y di lo que necesitas. Un agente propone, otro busca errores y un tercero escribe. Después Fabric comprueba cada cita contra tus fuentes.")}</p>
        <div className="ways"><a className="go" href={APP}>{t("Use it on the web","Usar en la web")}</a><a href="#install">{t("Install on my computer","Instalar en mi computadora")}</a></div></div>
      <figure aria-label={t("Example of a notebook","Ejemplo de un cuaderno")}>
        <div><small>{t("Sources","Fuentes")}</small><b>{t("meeting.md","reunion.md")}</b><b>{t("budget.csv","presupuesto.csv")}</b></div>
        <div><small>{t("Your document","Tu documento")}</small><strong>{t("Plan for the visit","Plan de la visita")}</strong>
          <p>{t("Ana books the bus: ","Ana reserva el autobús: ")}<mark>{t("“confirm before 20 March”","“confirmar antes del 20 de marzo”")}</mark></p>
          <p>{t("Cost of the bus: ","Costo del autobús: ")}<mark className="no">{t("“300 euros, all included”","“300 euros, todo incluido”")}</mark></p>
          <ul><li>{t("1 quotation found in meeting.md","1 cita encontrada en reunion.md")}</li><li className="no">{t("1 quotation is not in your sources","1 cita no está en tus fuentes")}</li></ul></div>
        <figcaption>{t("Example","Ejemplo")}</figcaption></figure>
    </section>

    <section aria-labelledby="two"><h2 id="two">{t("Two ways to use it","Dos formas de usarlo")}</h2>
      <table><thead><tr><td/><th scope="col">{t("On the web","En la web")}</th><th scope="col">{t("Installed","Instalado")}</th></tr></thead>
        <tbody>{ROWS.map(([what,web,own])=><tr key={what}><th scope="row">{what}</th><td data-on={t("On the web","En la web")}>{web}</td><td data-on={t("Installed","Instalado")}>{own}</td></tr>)}</tbody></table></section>

    <section id="install" className="install" aria-labelledby="install-title"><div><h2 id="install-title">{t("Install Fabric","Instalar Fabric")}</h2>
      <p>{t("Paste this once in a terminal. After that, Fabric has an icon among your applications.","Pega esto una sola vez en una terminal. Después, Fabric tiene un icono entre tus aplicaciones.")}</p>
      <p className="small">{t("For Linux and macOS. It needs no administrator password and it changes only your user's folder.","Para Linux y macOS. No pide contraseña de administrador y solo cambia la carpeta de tu usuario.")}</p></div>
      <div><pre>{command}</pre><button className="copy" onClick={()=>navigator.clipboard.writeText(command).then(()=>say(t("Copied.","Copiado.")),()=>say(t("Select the text and copy it.","Selecciona el texto y cópialo.")))}>{t("Copy","Copiar")}</button> <span role="status">{said}</span></div></section>

    <section id="guides" aria-labelledby="guides-title"><h2 id="guides-title">{t("Guides","Guías")}</h2>
      <div className="guides">{GUIDES.map(([title,steps])=><article key={title}><h3>{title}</h3>{steps}</article>)}</div></section>

    <section id="questions" aria-labelledby="questions-title"><h2 id="questions-title">{t("Questions","Preguntas")}</h2>
      {QUESTIONS.map(([q,a])=><details key={q}><summary>{q}</summary><p>{a}</p></details>)}
      {assistant}</section>

    <section id="terms" aria-labelledby="terms-title"><h2 id="terms-title">{t("Terms and privacy","Términos y privacidad")}</h2>
      <dl>{TERMS.map(([what,text])=><div key={what}><dt>{what}</dt><dd>{text}</dd></div>)}</dl>
      <p className="small">{t("Version of 1 January 2027.","Versión del 1 de enero de 2027.")}</p></section>
    <footer><span>Fabric</span><a href={REPO}>{t("Source code","Código fuente")}</a><a href={REPO+"/issues"}>{t("Report a problem","Reportar un problema")}</a></footer>
  </div>;
}
