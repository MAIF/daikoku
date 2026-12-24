import {useState} from "react";
import {IValidationStep} from "../../../../types";

export const useSubscriptionProcess = (initialSteps: IValidationStep[], initialTemplateId: string | null = null,) => {
  const [steps, setSteps] = useState(initialSteps);
  const [templateId, setTemplateId] = useState(initialTemplateId);
  const selectTemplate = (templateId: string | null, process: IValidationStep[]) => {
    setTemplateId(templateId)
    setSteps(process)
  }
  const clearTemplate = () => {
    setTemplateId(null)
    setSteps([])
  }
  const extractTemplate = (process:IValidationStep[]) => {
    setTemplateId(null)
    setSteps(process)
  }
  const isLocked = !!templateId;

  return { steps, setSteps, templateId, setTemplateId, selectTemplate, clearTemplate, extractTemplate, isLocked};
};
