/** Loads faker for one country only when it is needed. */
import type { Faker } from '@faker-js/faker';
import { Country, Names } from './fake';

const LOAD: Record<Country, () => Promise<{ faker: Faker }>> = {
  IN: () => import('@faker-js/faker/locale/en_IN'),
  US: () => import('@faker-js/faker/locale/en_US'),
  GB: () => import('@faker-js/faker/locale/en_GB'),
};

export async function loadNames(c: Country): Promise<Names> {
  const { faker } = await LOAD[c]();
  return {
    seed: n => { faker.seed(n); },
    first: sex => faker.person.firstName(sex),
    last: () => faker.person.lastName(),
    street: () => `${faker.location.buildingNumber()} ${faker.location.street()}`,
    company: () => faker.company.name(),
    job: () => faker.person.jobTitle(),
    sentence: () => faker.lorem.sentence({ min: 4, max: 10 }),
  };
}
