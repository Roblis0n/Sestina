import { createContext } from "react";
import type { RevisionDeliveryEntryPointDto, RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import type { ManuscriptRevisionEntry } from "./ManuscriptRevisionWorkspace.js";

export const OpinionDeliveryNavigation = createContext<{
  target?: RevisionDeliveryNavigationDto;
  prepare: (entry: RevisionDeliveryEntryPointDto, origin: RevisionDeliveryNavigationDto) => void;
  revise?: (entry: ManuscriptRevisionEntry, origin: RevisionDeliveryNavigationDto) => void;
} | undefined>(undefined);
