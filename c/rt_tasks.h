/* rt_tasks.h : module de tâches temps réel réutilisable (É4).
   Tout est dans l'en-tête (comme util.h) : le makefile compile chaque fichier .c de c/
   en exécutable, donc le module ne peut pas être un .c sans main.

   Usage dans un noeud :
     #include "rt_tasks.h"
     static void travail(rt_task_t *t, long ev, void *arg){ ... }
     rt_task_t T1 = { .name="T1_vols", .node="A", .kind=RT_PERIODIC,
                      .P=100, .C=15, .D=100, .prio=70, .fn=travail };
     rt_start(&T1, rt_mode);          // rt_mode=1 : SCHED_FIFO (sudo)
     rt_release(&T4, ev_id);          // déclenche un job sporadique
     rt_alert_raise(ev_id, "porte G12 en panne");   // alerte critique, D=50 ms
     rt_stop(&T1); rt_report(tab, n, stdout);

   Chaque job affiche sa deadline et « respectée » ou « dépassée »
   et écrit une ligne dans le journal commun (log_event). */
#ifndef RT_TASKS_H
#define RT_TASKS_H
#include "../common/util.h"
#include <pthread.h>
#include <sched.h>
#include <semaphore.h>
#include <stdbool.h>
#include <sys/resource.h>
#include <sys/syscall.h>

#define RT_ALERT_MS   50     /* deadline de l'alerte critique */
#define RT_QUEUE      32     /* jobs sporadiques en attente max */

typedef enum { RT_PERIODIC, RT_SPORADIC, RT_APERIODIC } rt_kind_t;

typedef struct rt_task rt_task_t;
typedef void (*rt_fn)(rt_task_t *t, long ev_id, void *arg);

struct rt_task {
  /* --- à remplir --- */
  const char *name, *node;
  rt_kind_t kind;
  int P;            /* ms : période, ou inter-arrivée minimale (sporadique) */
  double C;         /* ms : WCET de référence (sert au calcul de charge) */
  int D;            /* ms : deadline relative (0 = aucune, ex. T7) */
  int prio;         /* priorité SCHED_FIFO 1..98 (si rt_mode) */
  bool critical;    /* un dépassement déclenche l'alerte critique */
  bool verbose;     /* affiche chaque job */
  int max_jobs;     /* 0 = jusqu'à rt_stop */
  rt_fn fn; void *arg;
  /* --- statistiques --- */
  long jobs, miss;
  double sum_resp, max_resp;
  /* --- interne --- */
  pthread_t th; sem_t sem; pthread_mutex_t mu; volatile int stop;
  int64_t q_rel[RT_QUEUE]; long q_ev[RT_QUEUE]; int q_head, q_n; long dropped;
};

/* ---------- vérification d'un job ---------- */
static void rt_alert_raise(long ev_id, const char *fmt, ...);

static inline bool rt_check(rt_task_t *t, long ev_id, int64_t rel_ns){
  double r = (now_ns() - rel_ns) / 1e6;
  bool ok = (t->D <= 0) || (r <= t->D);
  pthread_mutex_lock(&t->mu);
  t->jobs++; t->sum_resp += r;
  if (r > t->max_resp) t->max_resp = r;
  if (!ok) t->miss++;
  long k = t->jobs;
  pthread_mutex_unlock(&t->mu);
  if (t->D > 0) {
    if (t->verbose || !ok)
      printf("[%s] job %ld : réponse %.2f ms / deadline %d ms : %s\n",
             t->name, k, r, t->D, ok ? "respectée" : "dépassée");
    log_event(t->node ? t->node : "?", ev_id, t->name,
              "resp_ms=%.3f;D_ms=%d;%s", r, t->D, ok ? "respectee" : "depassee");
    if (!ok && t->critical)
      rt_alert_raise(ev_id, "%s a dépassé sa deadline (%.1f > %d ms)", t->name, r, t->D);
  }
  fflush(stdout);
  return ok;
}

/* ---------- corps des threads ---------- */
static void *rt_periodic_body(void *a){
  rt_task_t *t = a; struct timespec next; clock_gettime(CLOCK_MONOTONIC, &next);
  for (long k = 0; !t->stop && (t->max_jobs == 0 || k < t->max_jobs); k++) {
    add_ns(&next, (int64_t)t->P * 1000000LL);
    clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, NULL);
    if (t->stop) break;
    int64_t rel = (int64_t)next.tv_sec * 1000000000LL + next.tv_nsec;
    if (t->fn) t->fn(t, k, t->arg);
    rt_check(t, k, rel);
  }
  return NULL;
}

static void *rt_sporadic_body(void *a){
  rt_task_t *t = a;
  for (;;) {
    sem_wait(&t->sem);
    if (t->stop) break;
    pthread_mutex_lock(&t->mu);
    int64_t rel = t->q_rel[t->q_head]; long ev = t->q_ev[t->q_head];
    t->q_head = (t->q_head + 1) % RT_QUEUE; t->q_n--;
    pthread_mutex_unlock(&t->mu);
    if (t->fn) t->fn(t, ev, t->arg);
    rt_check(t, ev, rel);
  }
  return NULL;
}

/* T7 : tourne en boucle, priorité la plus basse, aucune deadline */
static void *rt_aperiodic_body(void *a){
  rt_task_t *t = a;
  setpriority(PRIO_PROCESS, (id_t)syscall(SYS_gettid), 19);  /* nice 19 */
  for (long k = 0; !t->stop && (t->max_jobs == 0 || k < t->max_jobs); k++) {
    int64_t rel = now_ns();
    if (t->fn) t->fn(t, k, t->arg);
    rt_check(t, k, rel);
    sched_yield();
  }
  return NULL;
}

/* ---------- API ---------- */

/* Démarre la tâche. rt_mode=1 : SCHED_FIFO avec t->prio (T7 : SCHED_IDLE).
   Renvoie 0, ou -1 si le système refuse (lancer avec sudo). */
static inline int rt_start(rt_task_t *t, int rt_mode){
  t->stop = 0; t->q_head = t->q_n = 0;
  pthread_mutex_init(&t->mu, NULL); sem_init(&t->sem, 0, 0);
  pthread_attr_t at; pthread_attr_init(&at);
  if (rt_mode) {
    struct sched_param sp = { .sched_priority = 0 };
    int pol = SCHED_IDLE;
    if (t->kind != RT_APERIODIC) { pol = SCHED_FIFO; sp.sched_priority = t->prio > 0 ? t->prio : 1; }
    pthread_attr_setinheritsched(&at, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&at, pol);
    pthread_attr_setschedparam(&at, &sp);
  }
  void *(*body)(void *) = t->kind == RT_PERIODIC ? rt_periodic_body
                        : t->kind == RT_SPORADIC ? rt_sporadic_body : rt_aperiodic_body;
  int e = pthread_create(&t->th, &at, body, t);
  pthread_attr_destroy(&at);
  if (e) { fprintf(stderr, "%s : création refusée (SCHED_FIFO -> lancer avec sudo)\n", t->name); return -1; }
  return 0;
}

/* Déclenche un job sporadique ; l'instant de rel. est maintenant. */
static inline int rt_release(rt_task_t *t, long ev_id){
  pthread_mutex_lock(&t->mu);
  if (t->q_n == RT_QUEUE) { t->dropped++; pthread_mutex_unlock(&t->mu); return -1; }
  int i = (t->q_head + t->q_n) % RT_QUEUE;
  t->q_rel[i] = now_ns(); t->q_ev[i] = ev_id; t->q_n++;
  pthread_mutex_unlock(&t->mu);
  sem_post(&t->sem);
  return 0;
}

static inline void rt_stop(rt_task_t *t){
  t->stop = 1;
  if (t->kind == RT_SPORADIC) sem_post(&t->sem);
  pthread_join(t->th, NULL);
}

/* Charge U = somme de C/P (périodiques + sporadiques au pire cas) */
static inline double rt_utilization(rt_task_t **ts, int n){
  double u = 0;
  for (int i = 0; i < n; i++) if (ts[i]->kind != RT_APERIODIC && ts[i]->P > 0) u += ts[i]->C / ts[i]->P;
  return u;
}

static inline void rt_report(rt_task_t **ts, int n, FILE *f){
  fprintf(f, "%-14s %-4s %5s %6s %5s %6s %10s %10s %6s\n",
          "tâche", "type", "P", "C", "D", "jobs", "rép.moy", "rép.max", "dépas.");
  for (int i = 0; i < n; i++) {
    rt_task_t *t = ts[i];
    const char *k = t->kind == RT_PERIODIC ? "per" : t->kind == RT_SPORADIC ? "spo" : "ape";
    fprintf(f, "%-14s %-4s %5d %6.1f %5d %6ld %7.2f ms %7.2f ms %6ld\n", t->name, k, t->P, t->C,
            t->D, t->jobs, t->jobs ? t->sum_resp / t->jobs : 0.0, t->max_resp, t->miss);
  }
  fprintf(f, "U (C/P, hors apériodique) = %.3f\n", rt_utilization(ts, n));
}

/* ---------- alerte critique (deadline 50 ms, priorité max) ---------- */
static char rt_alert_msg[RT_QUEUE][160];
static void rt_alert_fn(rt_task_t *t, long ev, void *arg){
  (void)arg; (void)t;
  printf("!!! ALERTE CRITIQUE (ev %ld) : %s\n", ev, rt_alert_msg[ev % RT_QUEUE]);
}
static rt_task_t RT_ALERT = { .name = "ALERTE", .node = "?", .kind = RT_SPORADIC,
                              .P = 0, .C = 1, .D = RT_ALERT_MS, .prio = 98, .fn = rt_alert_fn };

static int rt_alert_on = 0;

/* À appeler une fois au démarrage du noeud, avant rt_alert_raise */
static inline int rt_alert_start(const char *node, int rt_mode){
  RT_ALERT.node = node; RT_ALERT.verbose = true;
  int e = rt_start(&RT_ALERT, rt_mode);
  rt_alert_on = (e == 0);
  return e;
}
static inline void rt_alert_stop(void){ if (rt_alert_on) { rt_stop(&RT_ALERT); rt_alert_on = 0; } }
static void rt_alert_raise(long ev_id, const char *fmt, ...){
  va_list ap; va_start(ap, fmt);
  vsnprintf(rt_alert_msg[ev_id % RT_QUEUE], sizeof rt_alert_msg[0], fmt, ap);
  va_end(ap);
  if (rt_alert_on) rt_release(&RT_ALERT, ev_id);
  else printf("!!! ALERTE CRITIQUE (ev %ld, tâche alerte non démarrée) : %s\n", ev_id, rt_alert_msg[ev_id % RT_QUEUE]);
}

#endif
