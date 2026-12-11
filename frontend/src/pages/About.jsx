import { useUI } from "../ui.jsx";

const links = {
  GitHub: "https://github.com/krushnakaale",
  Portfolio: "https://krushnakaale.vercel.app",
  LinkedIn: "https://www.linkedin.com/in/krushnakaale",
  Instagram: "https://www.instagram.com/krushnakaale",
};

export default function About() {
  const { openExternal } = useUI();
  return (
    <section className="card" aria-labelledby="about-title">
      <h2 id="about-title">About YT Manager</h2>
      <div className="row">
        <img src={`${import.meta.env.BASE_URL}yt-manager.svg`} width="36" height="36" alt="" />
        <p>Version 2.0.0 · Developed by Krushna Kale</p>
      </div>
      <div className="row wrap">
        {Object.entries(links).map(([name, url]) => (
          <button type="button" className="btn" key={name} onClick={() => openExternal(url)}>{name}</button>
        ))}
      </div>
    </section>
  );
}
