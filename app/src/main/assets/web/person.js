(function () {
  "use strict";

  const stage = document.getElementById("personStage");
  const title = document.getElementById("personName");
  const summary = document.getElementById("personSummary");
  const bioNote = document.getElementById("personBioNote");
  const languages = document.getElementById("personLanguage");
  const status = document.getElementById("personStatus");
  const filters = document.getElementById("personFilters");
  const grid = document.getElementById("personCredits");
  const more = document.getElementById("personMore");
  const confirm = document.getElementById("personSearchConfirm");
  const pageSize = 24;
  const profiles = new Map();
  const languageKey = "us-web-person-language";
  const arabicText = /\p{Script=Arabic}/u;
  const nonActingGenres = new Set([99, 10763, 10764, 10767]); // Documentary, news, reality, talk.
  const labels = {
    back: ["‹ Back to title", "رجوع إلى تفاصيل العمل ›"],
    heading: ["Acting credits", "الأعمال التمثيلية"],
    all: ["All", "الكل"],
    movie: ["Movie", "فيلم"],
    movies: ["Movies", "أفلام"],
    series: ["Series", "مسلسلات"],
    more: ["Show more", "عرض المزيد"],
    question: ["Search this title?", "تبحث عن العمل؟"],
    prompt: ["Search the current source for", "تبحث في السيرفر الحالي عن"],
    questionMark: ["?", "؟"],
    cancel: ["Cancel", "إلغاء"],
    search: ["Search", "بحث"],
    noCredits: ["No acting credits listed.", "لا توجد أعمال تمثيلية مسجّلة."],
    loading: ["Loading profile and acting credits…", "جارٍ تحميل النبذة والأعمال…"],
    retry: ["Try again", "حاول تاني"],
    unavailable: ["This profile couldn’t be loaded.", "تعذّر تحميل صفحة الممثل."],
    born: ["Born", "تاريخ الميلاد"],
    noBio: ["No biography available.", "النبذة غير متاحة."],
    noCredits: ["No acting credits listed.", "مفيش أعمال تمثيلية مسجّلة."],
    englishBio: ["", "النبذة العربية غير متاحة. دي النسخة الإنجليزية."],
  };
  let language = window.USLang?.ar ? "ar" : "en-US";
  try {
    const saved = localStorage.getItem(languageKey);
    if (saved === "ar" || saved === "en-US") language = saved;
  } catch (_) {}
  let filter = "all";
  let limit = pageSize;
  let credits = [];
  let pendingTitle = "";
  let view = 0;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  function imageFor(path, size) {
    return /^\/[\w.-]+$/.test(path || "") ? "https://image.tmdb.org/t/p/" + size + path : "";
  }

  function tr(label) {
    return labels[label][language === "ar" ? 1 : 0];
  }

  function renderLanguage() {
    stage.dir = language === "ar" ? "rtl" : "ltr";
    stage.lang = language;
    filters.setAttribute("aria-label", language === "ar" ? "فلترة الأعمال التمثيلية" : "Filter acting credits");
    for (const node of stage.querySelectorAll("[data-person-text]")) node.textContent = tr(node.dataset.personText);
    for (const button of languages.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.language === language));
  }

  function getProfile(id, locale) {
    const key = locale + ":" + id;
    if (!profiles.has(key)) {
      const request = window.USEngine.tmdbGet("person/" + id, { language: locale, append_to_response: "combined_credits" }).then((data) => {
        if (String(data?.id) !== String(id) || !Array.isArray(data.combined_credits?.cast)) {
          if (profiles.get(key) === request) profiles.delete(key);
          return null;
        }
        return data;
      });
      profiles.set(key, request);
      if (profiles.size > 30) profiles.delete(profiles.keys().next().value);
    }
    return profiles.get(key);
  }

  function titles(work) {
    return (work.media_type === "movie" ? [work.title, work.original_title] : [work.name, work.original_name])
      .map((value) => String(value || "").trim());
  }

  function creditKey(work) {
    return work.media_type + ":" + work.id;
  }

  function catalogTitle(work, translatedWork) {
    const [englishTitle, originalTitle] = titles(work);
    if (work.original_language === "ar" || arabicText.test(originalTitle)) {
      const arabicTitle = [originalTitle, ...(translatedWork ? titles(translatedWork) : []), englishTitle]
        .find((name) => arabicText.test(name));
      return arabicTitle || originalTitle || englishTitle;
    }
    return englishTitle || originalTitle;
  }

  function actingRole(role) {
    const words = role.trim().toLowerCase();
    return !/\barchiv(?:e|al)\s+footage\b|\bstock footage\b|\bbehind the scenes\b|لقطات أرشيفية/.test(words)
      && !/^\(?(?:as\s+)?(?:self|himself|herself|themself|themselves|بنفسه|نفسه|بنفسها|نفسها)(?:$|[\s().:\/–—-])/.test(words)
      && !/^(?:guest|host|presenter|interviewee|panelist|participant)(?:\s*\(uncredited\))?$/.test(words);
  }

  function buildCredits(rows, translated = []) {
    const translatedWorks = new Map(translated.map((work) => [creditKey(work), work]));
    const translatedRoles = new Map((language === "ar" ? translated : []).filter((work) => work.credit_id).map((work) => [work.credit_id, work.character]));
    const byTitle = new Map();
    const today = new Date().toISOString().slice(0, 10);
    for (const work of rows) {
      const type = work.media_type;
      if (!work.id || (type !== "movie" && type !== "tv") || work.adult || work.genre_ids?.some((genre) => nonActingGenres.has(Number(genre)))) continue;
      const key = creditKey(work);
      const name = catalogTitle(work, translatedWorks.get(key));
      const date = (type === "movie" ? work.release_date : work.first_air_date) || "";
      const role = String(work.character || "").trim();
      if (!name || date > today || !actingRole(role) || (!date && !role && !work.vote_count)) continue;
      if (!byTitle.has(key)) {
        byTitle.set(key, { name, type, date, poster: work.poster_path, votes: Number(work.vote_count) || 0, roles: new Set() });
      }
      if (role) byTitle.get(key).roles.add(String(translatedRoles.get(work.credit_id) || role).trim());
    }
    return [...byTitle.values()].sort((a, b) => b.votes - a.votes || b.date.localeCompare(a.date) || a.name.localeCompare(b.name, language));
  }

  function creditButton(work) {
    const button = element("button");
    button.type = "button";
    button.className = "person-work";
    const frame = element("span");
    frame.className = "person-work-frame";
    const poster = element("img");
    poster.alt = "";
    poster.loading = "lazy";
    poster.decoding = "async";
    const fallback = posterFallback(work.type === "tv" ? "series" : "vod");
    poster.addEventListener("error", () => { poster.src = fallback; }, { once: true });
    poster.src = imageFor(work.poster, "w342") || fallback;
    frame.append(poster);

    const copy = element("span");
    copy.className = "person-work-copy";
    const label = element("strong", work.name);
    label.dir = "auto";
    const meta = [tr(work.type === "tv" ? "series" : "movie"), work.date.slice(0, 4)].filter(Boolean).join(" · ");
    copy.append(label, element("small", meta));
    if (work.roles.size) {
      const role = element("span", [...work.roles].join(" / "));
      role.dir = "auto";
      copy.append(role);
    }
    button.append(frame, copy);
    button.addEventListener("click", () => {
      pendingTitle = work.name;
      document.getElementById("personSearchWork").textContent = work.name;
      confirm.returnValue = "";
      confirm.showModal();
    });
    return button;
  }

  function renderCredits() {
    const shown = filter === "all" ? credits : credits.filter((work) => work.type === filter);
    for (const button of filters.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
    }
    grid.replaceChildren(...shown.slice(0, limit).map(creditButton));
    if (!shown.length) grid.append(element("p", tr("noCredits")));
    more.hidden = shown.length <= limit;
  }

  function saveListPosition() {
    const state = history.state;
    if (state?.view === "person") history.replaceState({ ...state, personFilter: filter, personLimit: limit }, document.title);
  }

  function showPortrait(photo, name) {
    const portrait = document.getElementById("personPortrait");
    if (!photo) {
      portrait.textContent = name.trim().charAt(0);
      return;
    }
    const img = element("img");
    img.alt = "";
    img.addEventListener("error", () => {
      if (portrait.firstChild === img) portrait.textContent = name.trim().charAt(0);
    }, { once: true });
    img.src = photo;
    portrait.replaceChildren(img);
  }

  async function show(state, focus = false) {
    if (!state.person || !/^[1-9]\d{0,8}$/.test(String(state.person.id))) return;
    const person = state.person;
    setLocalPageMode(false);
    setDeepMode(false);
    document.body.classList.remove("ph-search");
    document.getElementById("dkBar")?.classList.remove("searching");
    hideStages();
    const current = ++view;
    stage.classList.remove("hidden");
    renderLanguage();
    title.textContent = person.name;
    showPortrait(person.photo, person.name);
    document.getElementById("personFacts").textContent = "";
    summary.textContent = "";
    bioNote.textContent = "";
    status.textContent = tr("loading");
    document.getElementById("personFilmography").hidden = true;
    grid.replaceChildren();
    filter = state.personFilter || "all";
    limit = state.personLimit || pageSize;
    if (focus) title.focus({ preventScroll: true });

    const [english, arabic] = await Promise.all([
      getProfile(person.id, "en-US"),
      language === "ar" ? getProfile(person.id, "ar") : null,
    ]);
    if (current !== view) return;
    let translated = arabic?.combined_credits.cast;
    if (language === "en-US" && english?.combined_credits.cast.some((work) =>
      work.original_language === "ar" && !titles(work).some((name) => arabicText.test(name))
    )) {
      translated = (await getProfile(person.id, "ar"))?.combined_credits.cast;
      if (current !== view) return;
    }
    const data = arabic || english;
    if (!data) {
      const retry = element("button", tr("retry"));
      retry.type = "button";
      retry.className = "mini-back";
      retry.addEventListener("click", () => show(history.state, true));
      status.replaceChildren(element("p", tr("unavailable")), retry);
      return;
    }
    title.textContent = data.name || person.name;
    showPortrait(imageFor(data.profile_path, "h632") || person.photo, title.textContent);
    const facts = [];
    if (data.birthday) {
      const formatter = new Intl.DateTimeFormat(language === "ar" ? "ar-EG" : "en-US", { dateStyle: "long", timeZone: "UTC" });
      const birth = new Date(data.birthday);
      if (Number.isFinite(birth.getTime())) facts.push(tr("born") + " " + formatter.format(birth));
    }
    if (data.place_of_birth) facts.push(data.place_of_birth);
    document.getElementById("personFacts").textContent = facts.join(" · ");
    const localizedBio = arabic?.biography?.trim() || "";
    const englishBio = english?.biography?.trim() || "";
    const hasArabicBio = language === "ar" && arabicText.test(localizedBio);
    const bio = hasArabicBio ? localizedBio : englishBio || localizedBio;
    if (language === "ar" && bio && !hasArabicBio) bioNote.textContent = tr("englishBio");
    summary.lang = hasArabicBio || (!bio && language === "ar") ? "ar" : "en";
    summary.textContent = bio || tr("noBio");
    credits = buildCredits((english || data).combined_credits.cast, translated);
    status.textContent = "";
    document.getElementById("personFilmography").hidden = false;
    renderCredits();
    if (!focus) restoreScroll(state.scrollY);
  }

  languages.addEventListener("click", (event) => {
    const button = event.target.closest("[data-language]");
    if (!button || button.dataset.language === language) return;
    language = button.dataset.language;
    try { localStorage.setItem(languageKey, language); } catch (_) {}
    show({ ...history.state, scrollY: window.scrollY });
  });

  filters.addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (!button || button.dataset.filter === filter) return;
    filter = button.dataset.filter;
    limit = pageSize;
    saveListPosition();
    renderCredits();
  });
  more.addEventListener("click", () => {
    const firstNewCard = limit;
    limit += pageSize;
    saveListPosition();
    renderCredits();
    grid.querySelectorAll("button")[firstNewCard]?.focus({ preventScroll: true });
  });
  document.getElementById("personBack").addEventListener("click", () => internalBack(showCategories));
  confirm.addEventListener("close", () => {
    const query = pendingTitle;
    pendingTitle = "";
    if (confirm.returnValue === "search" && query) runSearch(query);
  });

  window.USPerson = {
    open(person) {
      const data = { id: person.id, name: person.name, photo: person.photo };
      pushView("person", { person: data });
      show(history.state, true);
    },
    show,
    hide() {
      view++;
      stage.classList.add("hidden");
      if (confirm.open) confirm.close("cancel");
    },
  };
})();
