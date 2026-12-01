import React, { useCallback, useEffect, useMemo, useState } from 'react';

const LETTERS = ['A', 'B', 'C', 'D'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const MODULE_SECONDS = 60;
const ALL_DOMAINS = 'All domains';

function formatTime(seconds) {
  const safe = Math.max(0, seconds);
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeAnswer(value) {
  return String(value ?? '').trim().replace(/\s+/g, '').replace(/,/g, '').replace(/^\+/, '');
}

function numberValue(value) {
  const normalized = normalizeAnswer(value);
  if (/^-?\d*\.?\d+$/.test(normalized)) return Number(normalized);
  const fraction = normalized.match(/^(-?\d+)\/(-?\d+)$/);
  return fraction && Number(fraction[2]) !== 0
    ? Number(fraction[1]) / Number(fraction[2])
    : null;
}

function isCorrect(question, answer) {
  if (answer === null || answer === undefined || answer === '') return false;
  if (question.type === 'fr') {
    const submitted = numberValue(answer);
    return (question.answers || []).some((accepted) => {
      const expected = numberValue(accepted);
      return normalizeAnswer(accepted) === normalizeAnswer(answer)
        || (submitted !== null && expected !== null && Math.abs(submitted - expected) < 1e-9);
    });
  }
  return answer === question.answer;
}

function QuestionText({ text = '' }) {
  const parts = text.split(/(\[\[u\]\]|\[\[\/u\]\]|_{3,})/g);
  let underlined = false;
  return (
    <>
      {parts.map((part, index) => {
        if (part === '[[u]]') {
          underlined = true;
          return null;
        }
        if (part === '[[/u]]') {
          underlined = false;
          return null;
        }
        if (/^_{3,}$/.test(part)) return <span className="blank" key={index} />;
        return underlined ? <u key={index}>{part}</u> : part;
      })}
    </>
  );
}

function QuestionImage({ src, alt, className = '' }) {
  if (!src) return null;
  return <img className={`question-image ${className}`} src={src} alt={alt} />;
}

function makeModule(questions, name) {
  return {
    name,
    questions,
    answers: Array(questions.length).fill(null),
    flags: Array(questions.length).fill(false),
    eliminated: questions.map(() => []),
    seconds: questions.length * MODULE_SECONDS,
  };
}

function sampleAdaptive(pool, count, distribution, usedIds, requiredDomains = []) {
  const portions = distribution.map((share) => Math.floor(count * share));
  let remainder = count - portions.reduce((sum, item) => sum + item, 0);
  const remainderOrder = [1, 0, 2];
  let position = 0;
  while (remainder > 0) {
    portions[remainderOrder[position]] += 1;
    remainder -= 1;
    position = (position + 1) % remainderOrder.length;
  }
  const result = [];
  requiredDomains.forEach((domain) => {
    if (result.length >= count) return;
    const question = shuffle(pool.filter(
      (item) => item.domain === domain && !usedIds.has(item.id),
    ))[0];
    if (question) {
      usedIds.add(question.id);
      result.push(question);
    }
  });
  let remainingCount = count - result.length;
  DIFFICULTIES.forEach((difficulty, index) => {
    if (remainingCount === 0) return;
    const alreadyChosen = result.filter((question) => question.difficulty === difficulty).length;
    const candidates = shuffle(pool.filter(
      (question) => question.difficulty === difficulty && !usedIds.has(question.id),
    ));
    const target = Math.min(remainingCount, Math.max(0, portions[index] - alreadyChosen));
    const chosen = candidates.slice(0, target);
    chosen.forEach((question) => usedIds.add(question.id));
    result.push(...chosen);
    remainingCount -= chosen.length;
  });
  const shortfall = count - result.length;
  if (shortfall > 0) {
    const remaining = shuffle(pool.filter((question) => !usedIds.has(question.id))).slice(0, shortfall);
    remaining.forEach((question) => usedIds.add(question.id));
    result.push(...remaining);
  }
  return shuffle(result);
}

function countCorrect(module) {
  return module.questions.reduce(
    (total, question, index) => total + (isCorrect(question, module.answers[index]) ? 1 : 0),
    0,
  );
}

export default function App() {
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const [section, setSection] = useState('');
  const [domain, setDomain] = useState('');
  const [skill, setSkill] = useState('All skills');
  const [questionCount, setQuestionCount] = useState(20);
  const [screen, setScreen] = useState('setup');
  const [quiz, setQuiz] = useState(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [hideTimer, setHideTimer] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  const [reviewFilter, setReviewFilter] = useState('all');
  const [showQuestionGrid, setShowQuestionGrid] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [mathImages, setMathImages] = useState(null);
  const [mathExplanations, setMathExplanations] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/data/catalog.json')
      .then((response) => {
        if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
        return response.json();
      })
      .then(setCatalog)
      .catch((cause) => setCatalogError(cause.message));
  }, []);

  const sections = catalog?.sections ?? [];
  const activeSection = sections.find((item) => item.id === section);
  const activeDomain = activeSection?.domains.find((item) => item.name === domain);
  const isAllDomains = domain === ALL_DOMAINS;
  const availableSkills = activeDomain?.skills ?? [];
  const bankCount = isAllDomains ? activeSection?.count ?? 0 : activeDomain?.count ?? 0;
  const selectedSkill = availableSkills.find((item) => item.name === skill);
  const selectedSkillCount = selectedSkill?.count ?? bankCount;
  const questionLimit = selectedSkillCount;
  const minimumCount = isAllDomains
    ? Math.max(2, activeSection?.domains.length ?? 0)
    : 2;
  const selectedCount = questionLimit
    ? Math.min(questionLimit, Math.max(minimumCount, Math.floor(Number(questionCount) || minimumCount)))
    : 0;
  const selectionLabel = isAllDomains
    ? `${activeSection?.name ?? section} · ${ALL_DOMAINS}`
    : domain;

  useEffect(() => {
    if (screen !== 'quiz' || confirmation) return undefined;
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          setTimeUp(true);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen, quiz?.moduleIndex, confirmation]);

  useEffect(() => {
    if (!confirmation) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setConfirmation(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [confirmation]);

  const finishModule = useCallback((expired = false) => {
    setQuiz((current) => {
      if (!current) return current;
      const modules = current.modules.map((item, index) => (
        index === current.moduleIndex
          ? { ...item, timeExpired: expired, secondsSpent: item.seconds - secondsLeft }
          : item
      ));
      if (current.moduleIndex === 0) {
        const firstModule = modules[0];
        const route = countCorrect(firstModule) / firstModule.questions.length >= 0.6
          ? 'harder'
          : 'easier';
        const usedIds = new Set(current.usedIds);
        const coveredDomains = new Set(firstModule.questions.map((question) => question.domain));
        const requiredDomains = current.requiredDomains.filter((domain) => !coveredDomains.has(domain));
        const secondQuestions = sampleAdaptive(
          current.pool,
          current.secondModuleCount,
          route === 'harder' ? [0.1, 0.4, 0.5] : [0.5, 0.4, 0.1],
          usedIds,
          requiredDomains,
        );
        return { ...current, modules: [...modules, makeModule(secondQuestions, 'Module 2')], route, usedIds };
      }
      return { ...current, modules };
    });
    setScreen((currentScreen) => {
      if (currentScreen !== 'quiz') return currentScreen;
      return quiz?.moduleIndex === 0 ? 'break' : 'results';
    });
    setTimeUp(false);
  }, [quiz, secondsLeft]);

  useEffect(() => {
    if (timeUp && screen === 'quiz') finishModule(true);
  }, [timeUp, screen, finishModule]);

  const startQuiz = async () => {
    if (!activeSection || !domain) return;
    setLoading(true);
    setError('');
    try {
      let pool;
      let imageBank = null;
      const selectedDomains = isAllDomains
        ? activeSection.domains
        : activeSection.domains.filter((item) => item.name === domain);
      const selectedDomainNames = new Set(selectedDomains.map((item) => item.name));
      if (section === 'math') {
        const mathMeta = await fetch('/data/math/index.json');
        if (!mathMeta.ok) throw new Error(`Could not load Math question details (${mathMeta.status}).`);
        const metadata = await mathMeta.json();
        pool = metadata.questions.filter((question) => (
          selectedDomainNames.has(question.domain) && (skill === 'All skills' || question.skill === skill)
        ));
        const imageBanks = await Promise.all(selectedDomains.map(async (item) => {
          const response = await fetch(`/data/math/${item.file}-questions.json`);
          if (!response.ok) throw new Error(`Could not load Math questions (${response.status}).`);
          return response.json();
        }));
        imageBank = Object.assign({}, ...imageBanks);
        pool = pool.map((question) => ({ ...question, ...imageBank[question.id] }));
      } else {
        const response = await fetch('/data/sat_reading_and_writing_database.json');
        if (!response.ok) throw new Error(`Could not load Reading and Writing questions (${response.status}).`);
        const database = await response.json();
        pool = database.questions.filter((question) => (
          selectedDomainNames.has(question.domain) && (skill === 'All skills' || question.skill === skill)
        ));
      }

      if (pool.length < minimumCount) {
        throw new Error('There are not enough questions for these settings. Choose a different skill or domain.');
      }
      const count = Math.min(selectedCount, pool.length);
      const usedIds = new Set();
      const firstCount = Math.ceil(count / 2);
      const requiredDomains = isAllDomains ? shuffle([...selectedDomainNames]) : [];
      const firstRequiredDomains = requiredDomains.slice(0, firstCount);
      const firstQuestions = sampleAdaptive(
        pool,
        firstCount,
        [0.2, 0.6, 0.2],
        usedIds,
        firstRequiredDomains,
      );
      const modules = [makeModule(firstQuestions, 'Module 1')];
      setMathImages(imageBank);
      setMathExplanations(null);
      setQuiz({
        domain,
        section,
        requiredDomains,
        pool,
        usedIds: [...usedIds],
        modules,
        moduleIndex: 0,
        secondModuleCount: count - Math.ceil(count / 2),
        secondsSpent: 0,
      });
      setQuestionIndex(0);
      setSecondsLeft(modules[0].seconds);
      setTimeUp(false);
      setScreen('quiz');
    } catch (cause) {
      setError(cause.message || 'Questions could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const startSecondModule = () => {
    setQuiz((current) => ({ ...current, moduleIndex: 1 }));
    setQuestionIndex(0);
    setSecondsLeft(quiz.modules[1].seconds);
    setTimeUp(false);
    setScreen('quiz');
  };

  const currentModule = quiz?.modules[quiz.moduleIndex];
  const currentQuestion = currentModule?.questions[questionIndex];
  const currentAnswer = currentModule?.answers[questionIndex] ?? null;
  const answeredCount = currentModule?.answers.filter((answer) => answer !== null).length ?? 0;

  const updateModule = (updater) => {
    setQuiz((current) => {
      if (!current) return current;
      const modules = current.modules.map((module, index) => (
        index === current.moduleIndex ? updater(module) : module
      ));
      return { ...current, modules };
    });
  };

  const setAnswer = (answer) => updateModule((module) => {
    const answers = [...module.answers];
    answers[questionIndex] = answer;
    return { ...module, answers };
  });

  const toggleElimination = (letter) => updateModule((module) => {
    const eliminated = module.eliminated.map((letters) => [...letters]);
    const current = eliminated[questionIndex] ?? [];
    eliminated[questionIndex] = current.includes(letter)
      ? current.filter((item) => item !== letter)
      : [...current, letter];
    const answers = [...module.answers];
    if (eliminated[questionIndex].includes(letter) && answers[questionIndex] === letter) {
      answers[questionIndex] = null;
    }
    return { ...module, eliminated, answers };
  });

  const toggleFlag = () => updateModule((module) => {
    const flags = [...module.flags];
    flags[questionIndex] = !flags[questionIndex];
    return { ...module, flags };
  });

  const submitCurrentModule = () => {
    const uncompleted = currentModule.answers.filter((answer) => answer === null || answer === '').length;
    const flagged = currentModule.flags.filter(Boolean).length;
    const warnings = [
      uncompleted ? `${uncompleted} unanswered` : '',
      flagged ? `${flagged} marked for review` : '',
    ].filter(Boolean);
    if (warnings.length) {
      setConfirmation({
        title: 'Submit this module?',
        message: `There are ${warnings.join(' and ')}. Submit anyway?`,
        confirmLabel: 'Submit',
        action: 'submit',
      });
    } else {
      finishModule(false);
    }
  };

  const loadExplanations = useCallback(async () => {
    if (quiz?.section !== 'math' || mathExplanations || !activeSection) return;
    try {
      const explanationDomains = quiz.domain === ALL_DOMAINS
        ? activeSection.domains
        : activeSection.domains.filter((item) => item.name === quiz.domain);
      const explanationBanks = await Promise.all(explanationDomains.map(async (item) => {
        const response = await fetch(`/data/math/${item.file}-explanations.json`);
        if (!response.ok) throw new Error(`Could not load Math explanations (${response.status}).`);
        return response.json();
      }));
      setMathExplanations(Object.assign({}, ...explanationBanks));
    } catch (cause) {
      setError(cause.message || 'Math explanations could not be loaded.');
    }
  }, [quiz?.section, quiz?.domain, mathExplanations, activeSection]);

  useEffect(() => {
    if (screen === 'results') loadExplanations();
  }, [screen, loadExplanations]);

  const resultItems = useMemo(() => (
    quiz?.modules.flatMap((module, moduleIndex) => module.questions.map((question, index) => ({
      question,
      answer: module.answers[index],
      correct: isCorrect(question, module.answers[index]),
      moduleIndex,
    }))) ?? []
  ), [quiz]);
  const filteredResults = reviewFilter === 'wrong'
    ? resultItems.filter((item) => !item.correct)
    : resultItems;
  const totalCorrect = resultItems.filter((item) => item.correct).length;
  const totalSeconds = quiz?.modules.reduce(
    (total, module, index) => total + (
      module.secondsSpent
      ?? (index === quiz.moduleIndex && screen === 'quiz' ? module.seconds - secondsLeft : 0)
    ),
    0,
  ) ?? 0;

  const resetSetup = () => {
    setScreen('setup');
    setQuiz(null);
    setError('');
    setMathImages(null);
    setMathExplanations(null);
    setShowQuestionGrid(false);
    setConfirmation(null);
  };
  const handleConfirmation = () => {
    const action = confirmation?.action;
    setConfirmation(null);
    if (action === 'exit') resetSetup();
    if (action === 'submit') finishModule(false);
  };
  const requestExit = (message, confirmLabel) => {
    setConfirmation({
      title: 'Exit without saving?',
      message,
      confirmLabel,
      action: 'exit',
    });
  };
  const chooseSection = (nextSection) => {
    setSection(nextSection);
    setDomain('');
    setSkill('All skills');
    setError('');
  };
  const chooseDomain = (nextDomain, count) => {
    setDomain(nextDomain);
    setSkill('All skills');
    const nextMinimumCount = nextDomain === ALL_DOMAINS
      ? Math.max(2, activeSection?.domains.length ?? 0)
      : 2;
    setQuestionCount(Math.min(count, Math.max(nextMinimumCount, Number(questionCount) || nextMinimumCount)));
    setError('');
  };
  const chooseSkill = (nextSkill, count) => {
    setSkill(nextSkill);
    setQuestionCount(Math.min(count, Math.max(2, Number(questionCount) || 20)));
  };

  if (catalogError) {
    return <main className="setup-app"><section className="card loading-card"><h1>Could not load SAT Practice</h1><p>{catalogError}</p><button className="button" onClick={() => window.location.reload()}>Try again</button></section></main>;
  }
  if (!catalog) return <main className="setup-app"><section className="card loading-card">Loading your question bank…</section></main>;

  if (screen === 'quiz' && currentQuestion && currentModule) {
    return (
      <main className="exam">
        <header className="exam-header">
          <div className="exam-title"><strong>{currentQuestion.skill}</strong><span>{selectionLabel}{currentModule.name ? ` · ${currentModule.name}` : ''}</span></div>
          <div className="timer-block"><strong className={secondsLeft <= 60 ? 'timer low' : 'timer'}>{hideTimer ? '•:••' : formatTime(secondsLeft)}</strong><button className="text-button" onClick={() => setHideTimer((hidden) => !hidden)}>{hideTimer ? 'Show' : 'Hide'}</button></div>
          <button className="button button-outline" onClick={() => requestExit('Your answers in this quiz will be lost.', 'Exit quiz')}>Exit</button>
        </header>
        <div className="exam-progress"><span style={{ width: `${((questionIndex + 1) / currentModule.questions.length) * 100}%` }} /></div>
        <div className="exam-content">
          <section className="question-pane" aria-label="Question">
            {quiz.section === 'math'
              ? <QuestionImage src={currentQuestion.images?.question} alt="Math question" />
              : <ReadingQuestion question={currentQuestion} />}
          </section>
          <section className="answer-pane" aria-label="Answer">
            <div className="question-toolbar">
              <span className="question-number">Question {questionIndex + 1} of {currentModule.questions.length}</span>
              <button className={`text-button ${currentModule.flags[questionIndex] ? 'flagged' : ''}`} onClick={toggleFlag}>
                {currentModule.flags[questionIndex] ? '★ Marked for review' : '☆ Mark for review'}
              </button>
            </div>
            {quiz.section === 'math' ? (
              currentQuestion.type === 'fr'
                ? <label className="answer-label">Your answer<input className="free-response" value={currentAnswer ?? ''} onChange={(event) => setAnswer(event.target.value || null)} placeholder="Enter a number or fraction" /></label>
                : <div className="answer-options" role="radiogroup" aria-label="Answer choices">
                  {LETTERS.map((letter) => {
                    const eliminated = currentModule.eliminated[questionIndex]?.includes(letter);
                    return (
                      <div className="answer-choice-row" key={letter}>
                        <button
                          className={`answer-option ${currentAnswer === letter ? 'selected' : ''} ${eliminated ? 'eliminated' : ''}`}
                          onClick={() => !eliminated && setAnswer(letter)}
                        >
                          <b>{letter}</b><span className="choice-content"><QuestionImage src={currentQuestion.images?.choices?.[letter]} alt={`Choice ${letter}`} /></span>
                        </button>
                        <button
                          className={`eliminate-button ${eliminated ? 'undo' : ''}`}
                          type="button"
                          aria-label={`${eliminated ? 'Undo elimination of' : 'Eliminate'} option ${letter}`}
                          title={`${eliminated ? 'Undo' : 'Eliminate'} option ${letter}`}
                          onClick={() => toggleElimination(letter)}
                        >
                          {eliminated ? 'Undo' : '×'}
                        </button>
                      </div>
                    );
                  })}
                </div>
            ) : (
              <>
                <h1 className="prompt">{currentQuestion.goal ? `${currentQuestion.goal} ` : ''}{currentQuestion.prompt}</h1>
                <div className="answer-options" role="radiogroup" aria-label="Answer choices">
                  {LETTERS.map((letter) => {
                    const eliminated = currentModule.eliminated[questionIndex]?.includes(letter);
                    return (
                      <div className="answer-choice-row" key={letter}>
                        <button
                          className={`answer-option ${currentAnswer === letter ? 'selected' : ''} ${eliminated ? 'eliminated' : ''}`}
                          onClick={() => !eliminated && setAnswer(letter)}
                        >
                          <b>{letter}</b><span className="choice-content">{currentQuestion.choices[letter]}</span>
                        </button>
                        <button
                          className={`eliminate-button ${eliminated ? 'undo' : ''}`}
                          type="button"
                          aria-label={`${eliminated ? 'Undo elimination of' : 'Eliminate'} option ${letter}`}
                          title={`${eliminated ? 'Undo' : 'Eliminate'} option ${letter}`}
                          onClick={() => toggleElimination(letter)}
                        >
                          {eliminated ? 'Undo' : '×'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
        <footer className="exam-footer">
          <span>{answeredCount} of {currentModule.questions.length} answered</span>
          <div className="question-list-wrap">
            <button
              className="question-list-button"
              type="button"
              aria-expanded={showQuestionGrid}
              aria-haspopup="dialog"
              onClick={() => setShowQuestionGrid((visible) => !visible)}
            >
              <span>Question {questionIndex + 1} of {currentModule.questions.length}</span>
            </button>
            {showQuestionGrid && (
              <section className="question-list-dropdown" role="dialog" aria-label="Question list">
                <header><h2>{currentModule.name || 'Practice'} questions</h2></header>
                <p className="grid-legend"><span className="legend-dot answered" /> Answered <span className="legend-dot" /> Not answered <span className="legend-flag">★</span> Review</p>
                <div className="question-grid">{currentModule.questions.map((question, index) => (
                  <button key={question.id} className={`grid-question ${currentModule.answers[index] !== null ? 'answered' : ''} ${index === questionIndex ? 'current' : ''}`} aria-label={`Question ${index + 1}${currentModule.answers[index] !== null ? ', answered' : ', not answered'}${currentModule.flags[index] ? ', marked for review' : ''}`} onClick={() => {
                    setQuestionIndex(index);
                    setShowQuestionGrid(false);
                  }}>{index + 1}{currentModule.flags[index] && <span>★</span>}</button>
                ))}</div>
              </section>
            )}
          </div>
          <div className="footer-actions">
            <button className="button button-outline" disabled={questionIndex === 0} onClick={() => setQuestionIndex((index) => index - 1)}>Back</button>
            {questionIndex < currentModule.questions.length - 1
              ? <button className="button" onClick={() => setQuestionIndex((index) => index + 1)}>Next</button>
              : <button className="button" onClick={submitCurrentModule}>Submit module</button>}
          </div>
        </footer>
        {confirmation && <ConfirmationDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          onCancel={() => setConfirmation(null)}
          onConfirm={handleConfirmation}
        />}
      </main>
    );
  }

  if (screen === 'break' && quiz) {
    return (
      <main className="page">
        <header className="topbar"><a className="brand" href="#" onClick={(event) => { event.preventDefault(); resetSetup(); }}>SAT Practice</a><span>Adaptive test</span></header>
        <section className="card break-card">
          <span className="eyebrow">MODULE 1 COMPLETE</span>
          <h1>Take a breath. Your next module is ready.</h1>
          <p>Based on your first module, Module 2 will be <strong>{quiz.route}</strong>. You’ll have {formatTime(quiz.modules[1].seconds)} to answer {quiz.modules[1].questions.length} questions.</p>
          <div className="card-actions"><button className="button button-outline" onClick={() => requestExit('Your Module 1 answers will be lost.', 'Exit practice')}>Exit practice</button><button className="button" onClick={startSecondModule}>Start module 2</button></div>
        </section>
        {confirmation && <ConfirmationDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          onCancel={() => setConfirmation(null)}
          onConfirm={handleConfirmation}
        />}
      </main>
    );
  }

  if (screen === 'results' && quiz) {
    const usedSeconds = Math.max(0, totalSeconds);
    const byDifficulty = DIFFICULTIES.map((level) => {
      const questions = resultItems.filter((item) => item.question.difficulty === level);
      return { level, total: questions.length, correct: questions.filter((item) => item.correct).length };
    }).filter((item) => item.total);
    return (
      <main className="page">
        <header className="topbar"><a className="brand" href="#" onClick={(event) => { event.preventDefault(); resetSetup(); }}>SAT Practice</a><span>{selectionLabel} · Results</span></header>
        <section className="results-summary">
          <span className="eyebrow">PRACTICE COMPLETE</span>
          <h1>Good work. Here’s your recap.</h1>
          <div className="stats-grid">
            <Stat label="Score" value={`${totalCorrect}/${resultItems.length}`} />
            <Stat label="Accuracy" value={`${Math.round((totalCorrect / resultItems.length) * 100)}%`} />
            <Stat label="Time used" value={formatTime(usedSeconds)} />
            <Stat label="Avg. per question" value={`${Math.round(usedSeconds / resultItems.length)} sec`} />
          </div>
          <p className="route-note">Module 2 routed <strong>{quiz.route}</strong> based on your Module 1 result ({countCorrect(quiz.modules[0])}/{quiz.modules[0].questions.length} correct).</p>
        </section>
        {byDifficulty.length > 0 && <section className="card difficulty-card"><h2>By difficulty</h2><div className="difficulty-list">{byDifficulty.map((item) => <div key={item.level}><span className={`difficulty-pill ${item.level.toLowerCase()}`}>{item.level}</span><strong>{item.correct}/{item.total}</strong><span>{Math.round((item.correct / item.total) * 100)}% correct</span></div>)}</div></section>}
        <section className="review-section">
          <div className="section-heading"><div><span className="eyebrow">QUESTION REVIEW</span><h2>Review your answers</h2></div><div className="filter-buttons"><button className={reviewFilter === 'all' ? 'filter active' : 'filter'} onClick={() => setReviewFilter('all')}>All</button><button className={reviewFilter === 'wrong' ? 'filter active' : 'filter'} onClick={() => setReviewFilter('wrong')}>Missed ({resultItems.length - totalCorrect})</button></div></div>
          {filteredResults.map((item, index) => (
            <ReviewCard key={`${item.question.id}-${index}`} item={item} index={resultItems.indexOf(item) + 1} section={quiz.section} mathImages={mathImages} mathExplanations={mathExplanations} />
          ))}
          {filteredResults.length === 0 && <div className="card all-correct">Every answer was correct. Excellent work!</div>}
        </section>
        <div className="results-actions"><button className="button" onClick={resetSetup}>Start another practice set</button></div>
      </main>
    );
  }

  return (
    <main className="setup-app">
      <header className="exam-header setup-header">
        <div className="exam-title"><strong>SAT Practice</strong><span>Choose a section, a domain or the full section, then set your quiz length</span></div>
        <div />
        <span className="question-total">{catalog.total.toLocaleString()} questions</span>
      </header>
      <div className="setup-body">
        <div className="setup-content">
          <section className="setup-section">
            <div className="setup-heading"><span className="step-number">1</span><h2>Section</h2></div>
            <div className="section-cards">
              {sections.map((item) => (
                <button key={item.id} className={`section-card pickc ${section === item.id ? 'chosen' : ''}`} onClick={() => chooseSection(item.id)} aria-pressed={section === item.id}>
                  <span className="rad">{section === item.id && <i />}</span>
                  <span className="section-card-copy"><strong>{item.name}</strong><small>{item.count.toLocaleString()} questions</small></span>
                </button>
              ))}
            </div>
          </section>
          {activeSection && <section className="setup-section">
            <div className="setup-heading"><span className="step-number">2</span><h2>Domain</h2></div>
            <div className="domain-grid">
              <button key={ALL_DOMAINS} className={`domain-card pickc ${isAllDomains ? 'chosen' : ''}`} onClick={() => chooseDomain(ALL_DOMAINS, activeSection.count)} aria-pressed={isAllDomains}>
                <span className="rad">{isAllDomains && <i />}</span>
                <span><strong>All domains</strong><small>{activeSection.count.toLocaleString()} questions · full section</small></span>
              </button>
              {activeSection.domains.map((item) => (
                <button key={item.name} className={`domain-card pickc ${domain === item.name ? 'chosen' : ''}`} disabled={!item.count} onClick={() => chooseDomain(item.name, item.count)} aria-pressed={domain === item.name}>
                  <span className="rad">{domain === item.name && <i />}</span>
                  <span><strong>{item.name}</strong><small>{item.count.toLocaleString()} questions</small></span>
                </button>
              ))}
            </div>
          </section>}
          {domain && <section className="setup-section">
            <div className="setup-heading"><span className="step-number">3</span><h2>Quiz settings</h2></div>
            <div className="settings-card">
              {activeDomain && <div className="setting-block">
                <span className="setting-label">Skill</span>
                <div className="pills"><button className={skill === 'All skills' ? 'pill selected' : 'pill'} onClick={() => chooseSkill('All skills', bankCount)}>All skills ({bankCount})</button>{availableSkills.map((item) => <button key={item.name} className={skill === item.name ? 'pill selected' : 'pill'} onClick={() => chooseSkill(item.name, item.count)}>{item.name} ({item.count})</button>)}</div>
              </div>}
              {isAllDomains && <p className="section-test-note">Questions will be selected across every domain in {activeSection.name}.</p>}
              <div className="setting-grid">
                <div className="setting-block question-count"><span className="setting-label">Number of questions</span><div className="count-input"><input type="number" min={minimumCount} max={questionLimit} step="1" value={questionCount} onChange={(event) => setQuestionCount(event.target.value)} onBlur={() => setQuestionCount(selectedCount)} /><span>of {questionLimit}</span></div></div>
              </div>
              <p className="timing-note">Adaptive test: two timed modules. Your Module 1 result adjusts the difficulty of Module 2. About one minute per question.</p>
              {error && <p className="error-message" role="alert">{error}</p>}
            </div>
          </section>}
        </div>
      </div>
      <footer className="exam-footer setup-footer">
        <span>{activeSection ? `${activeSection.name}${domain ? ` › ${isAllDomains ? ALL_DOMAINS : activeDomain?.name}` : ''}` : 'Select a section'}</span>
        <span>{domain ? `${selectedCount} questions · 2 modules` : ''}</span>
        <div className="footer-actions"><button className="button" disabled={!domain || questionLimit < minimumCount || loading} onClick={startQuiz}>{loading ? 'Loading…' : 'Start'}</button></div>
      </footer>
    </main>
  );
}

function SectionHeading({ number, title }) {
  return <div className="section-heading"><span className="step-number">{number}</span><h2>{title}</h2></div>;
}

function ConfirmationDialog({ title, message, confirmLabel, onCancel, onConfirm }) {
  return (
    <div className="confirmation-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section
        className="confirmation-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmation-title"
        aria-describedby="confirmation-message"
      >
        <h2 id="confirmation-title">{title}</h2>
        <p id="confirmation-message">{message}</p>
        <div className="confirmation-actions">
          <button className="button button-outline" autoFocus onClick={onCancel}>Cancel</button>
          <button className="button" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }) {
  return <div className="stat"><span>{label}</span><strong>{value}</strong></div>;
}

function ReadingQuestion({ question }) {
  return (
    <div className="reading-question">
      {question.figure?.data && <QuestionImage src={question.figure.data} alt={question.figure.text || 'Question figure'} className="figure-image" />}
      {question.notes
        ? <><p className="notes-intro">While researching a topic, a student has taken the following notes:</p><ul>{question.notes.map((note, index) => <li key={index}>{note}</li>)}</ul></>
        : <p className="passage"><QuestionText text={question.passage || ''} /></p>}
    </div>
  );
}

function ReviewCard({ item, index, section, mathImages, mathExplanations }) {
  const { question, answer, correct, moduleIndex } = item;
  const image = mathImages?.[question.id];
  const explanation = mathExplanations?.[question.id]?.explanation;
  return (
    <article className="review-card">
      <header><span className="review-number">{String(index).padStart(2, '0')}</span><span className={`difficulty-pill ${question.difficulty.toLowerCase()}`}>{question.difficulty}</span><span className="review-skill">{question.skill}</span><span className={`result-pill ${correct ? 'correct' : 'incorrect'}`}>{answer === null || answer === '' ? 'Unanswered' : correct ? 'Correct' : 'Incorrect'}</span></header>
      <div className="review-content">
        {section === 'math'
          ? <QuestionImage src={image?.question} alt="Math question" />
          : <ReadingQuestion question={question} />}
        {section !== 'math' && <><p className="review-prompt">{question.goal ? `${question.goal} ` : ''}{question.prompt}</p><div className="review-choices">{LETTERS.map((letter) => <p className={`${letter === question.answer ? 'answer-correct' : ''} ${answer === letter && !correct ? 'answer-wrong' : ''}`} key={letter}><b>{letter}.</b> {question.choices[letter]}{letter === question.answer ? ' · Correct answer' : ''}{answer === letter && !correct ? ' · Your answer' : ''}</p>)}</div></>}
        {section === 'math' && question.type === 'mc' && <div className="review-choices math-choices">{LETTERS.map((letter) => <div className={`${letter === question.answer ? 'answer-correct' : ''} ${answer === letter && !correct ? 'answer-wrong' : ''}`} key={letter}><b>{letter}.</b><QuestionImage src={image?.choices?.[letter]} alt={`Choice ${letter}`} />{letter === question.answer ? ' Correct' : ''}{answer === letter && !correct ? ' Your answer' : ''}</div>)}</div>}
        {section === 'math' && question.type === 'fr' && <p className="review-prompt">Your answer: <strong>{answer || 'No answer'}</strong> · Accepted: {(question.answers || []).join(', ')}</p>}
        <p className="explanation"><strong>Explanation</strong>{section === 'math' ? <QuestionImage src={explanation} alt="Math explanation" /> : <span>{question.rationale}</span>}</p>
        {moduleIndex > 0 && <span className="module-label">Module {moduleIndex + 1}</span>}
      </div>
    </article>
  );
}
