import AppEnv from '#conf/AppEnv.js'
import { PsychicApp } from '@rvoh/psychic'
import { PsychicAppWorkers } from '@rvoh/psychic-workers'
import { Queue, Worker } from 'bullmq'
import { Cluster, Redis } from 'ioredis'

export default (psy: PsychicApp) => {
  psy.plugin(async () => {
    await PsychicAppWorkers.init(psy, initializeWorkers)
  })
}

function initializeWorkers(workersApp: PsychicAppWorkers) {
  workersApp.set('background', {
    defaultWorkstream: {
      // https://docs.bullmq.io/guide/parallelism-and-concurrency
      workerCount: 1,
      concurrency: 10,
    },

    namedWorkstreams: [
      {
        name: 'NamedWorkstream',
        workerCount: 1,
      },

      // Rate limited workstream: at most `max` jobs start per `duration` ms, counted per
      // queue in Redis, so every worker and process on this workstream shares one counter.
      // Works on open-source BullMQ; BullMQ Pro additionally applies it as a group rate limit.
      // https://docs.bullmq.io/guide/rate-limiting
      // {
      //   name: 'RateLimitedWorkstream',
      //   // https://docs.bullmq.io/guide/parallelism-and-concurrency
      //   workerCount: 1,
      //   concurrency: 10,
      //   rateLimit: {
      //     max: 100,
      //     duration: 1000,
      //   },
      // },
    ],

    providers: {
      Queue,
      Worker,
    },

    defaultBullMQQueueOptions: {
      defaultJobOptions: {
        removeOnComplete: 1000,
        removeOnFail: 20000,
        // 524,288,000 ms (~6.1 days) using algorithm:
        // "2 ^ (attempts - 1) * delay"
        attempts: 20,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
      },
    },

    // Any instance can push onto the queue. This is the producer (non-blocking)
    // connection, so it sets `enableOfflineQueue: false`: when Redis is down,
    // `queue.add()` fails fast instead of buffering jobs in memory that vanish on
    // restart. BullMQ recommends disabling the offline queue on the Queue while
    // leaving it on for Workers. https://docs.bullmq.io/patterns/failing-fast-when-redis-is-down
    defaultQueueConnection: AppEnv.isProduction
      ? new Cluster(
          [
            {
              host: AppEnv.string('BG_JOBS_REDIS_HOST'),
              port: AppEnv.integer('BG_JOBS_REDIS_PORT', { optional: true }) || 6379,
            },
          ],
          {
            slotsRefreshTimeout: 10000,
            dnsLookup: (address, callback) => callback(null, address),
            redisOptions: {
              username: AppEnv.string('BG_JOBS_REDIS_USERNAME'),
              password: AppEnv.string('BG_JOBS_REDIS_PASSWORD'),
              tls: {},
            },
            clusterRetryStrategy: (times: number) => Math.max(Math.min(Math.exp(times), 20000), 1000),
            enableOfflineQueue: false,
          },
        )
      : new Redis({
          host: AppEnv.string('BG_JOBS_REDIS_HOST', { optional: true }) || 'localhost',
          port: AppEnv.integer('BG_JOBS_REDIS_PORT', { optional: true }) || 6379,
          username: AppEnv.string('BG_JOBS_REDIS_USERNAME', { optional: true }),
          password: AppEnv.string('BG_JOBS_REDIS_PASSWORD', { optional: true }),
          // tls:  {},
          retryStrategy: (times: number) => Math.max(Math.min(Math.exp(times), 20000), 1000),
          enableOfflineQueue: false,
        }),

    // Only establish the worker Redis connection if on an instance that does the work.
    // This is the consumer (blocking) connection: Worker/QueueEvents use blocking Redis
    // commands (BLPOP/BRPOPLPUSH) on a duplicated connection, and BullMQ throws unless
    // `maxRetriesPerRequest: null`, so the block is never abandoned. Required — do not
    // change, and do NOT copy `null` to non-blocking connections (the queue connection
    // above and the websockets adapter connection fail fast instead). https://docs.bullmq.io/guide/connections
    defaultWorkerConnection: !AppEnv.boolean('WORKER_SERVICE')
      ? undefined
      : AppEnv.isProduction
        ? new Cluster(
            [
              {
                host: AppEnv.string('BG_JOBS_REDIS_HOST'),
                port: AppEnv.integer('BG_JOBS_REDIS_PORT', { optional: true }) || 6379,
              },
            ],
            {
              slotsRefreshTimeout: 15000,
              dnsLookup: (address, callback) => callback(null, address),
              redisOptions: {
                username: AppEnv.string('BG_JOBS_REDIS_USERNAME'),
                password: AppEnv.string('BG_JOBS_REDIS_PASSWORD'),
                tls: {},
                maxRetriesPerRequest: null,
              },
              clusterRetryStrategy: (times: number) => Math.max(Math.min(Math.exp(times), 20000), 1000),
            },
          )
        : new Redis({
            host: AppEnv.string('BG_JOBS_REDIS_HOST', { optional: true }) || 'localhost',
            port: AppEnv.integer('BG_JOBS_REDIS_PORT', { optional: true }) || 6379,
            username: AppEnv.string('BG_JOBS_REDIS_USERNAME', { optional: true }),
            password: AppEnv.string('BG_JOBS_REDIS_PASSWORD', { optional: true }),
            // tls:  {},
            maxRetriesPerRequest: null,
            retryStrategy: (times: number) => Math.max(Math.min(Math.exp(times), 20000), 1000),
          }),
  })

  // The total time this worker process takes to shut down. Running jobs get all but the last
  // 5 seconds. On a deploy, a job still running then is moved back to its queue and runs again
  // shortly after; after a crash, it is failed and retried per its attempts.
  // Keep this below your platform's kill timer (30 seconds by default on Kubernetes, ECS and
  // Heroku; pm2's kill_timeout is only 1.6 seconds by default, so raise it above this). To give
  // long jobs more time, raise the platform's kill timer first, then this.
  workersApp.set('shutdownTimeoutMs', 25000)

  // Only methods marked `@Backgroundable()`, from @rvoh/psychic-workers, can run as background
  // jobs. Backgrounding or scheduling any other method throws, and a worker refuses to run it.
  // This catches a method backgrounded by mistake. It also limits what someone who can write to
  // the app's Redis can run to the marked methods, though still with any arguments, so keep
  // Redis private.
  // A marked method is passed only its own arguments. To receive its job too, as its last
  // argument, mark it `@Backgroundable({ jobParam: true })`.
  workersApp.set('requireBackgroundableDecorator', true)

  // ******
  // HOOKS:
  // ******

  workersApp.on('workers:shutdown', () => {
    PsychicApp.log('SHUTDOWN WORKERS')
  })
}
